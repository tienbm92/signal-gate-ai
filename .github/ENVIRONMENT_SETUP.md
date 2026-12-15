# GitHub Environment Setup Guide

This guide explains how to configure GitHub repository secrets and environments for the CI/CD pipeline.

## Required Repository Secrets

Navigate to: **Settings → Secrets and variables → Actions**

### DigitalOcean Credentials
```
DIGITALOCEAN_ACCESS_TOKEN=<your-digitalocean-api-token>
```
Generate at: https://cloud.digitalocean.com/account/api/tokens

### App Platform IDs
```
DO_STAGING_APP_ID=<staging-app-id>
DO_PRODUCTION_APP_ID=<production-app-id>
```
Find in DigitalOcean dashboard under App Platform → Your App → Settings

### Notification Webhooks (Optional)
```
SLACK_WEBHOOK=<slack-webhook-url>
DISCORD_WEBHOOK_DEPLOY=<discord-webhook-url>
```

## Environment Configuration

### Staging Environment
Navigate to: **Settings → Environments → staging**

**Required secrets:**
- `DATABASE_URL` - Staging PostgreSQL connection string
- `REDIS_URL` - Staging Redis connection string
- `BINANCE_API_KEY` - Binance testnet API key
- `BINANCE_API_SECRET` - Binance testnet API secret
- `JWT_SECRET` - JWT signing secret (256-bit random)

**Optional secrets:**
- `BYBIT_API_KEY` - Bybit API key
- `BYBIT_API_SECRET` - Bybit API secret
- `DISCORD_WEBHOOK_SIGNALS` - Discord webhook for signals
- `DISCORD_WEBHOOK_MONITOR` - Discord webhook for monitoring
- `TELEGRAM_BOT_TOKEN` - Telegram bot token

**Protection rules:**
- ✅ Require reviewers (optional)
- ✅ Wait timer: 0 minutes

### Production Environment
Navigate to: **Settings → Environments → production**

**Required secrets:**
- `DATABASE_URL` - Production PostgreSQL connection string
- `REDIS_URL` - Production Redis connection string
- `BINANCE_API_KEY` - Binance mainnet API key
- `BINANCE_API_SECRET` - Binance mainnet API secret
- `JWT_SECRET` - JWT signing secret (256-bit random)

**Optional secrets:**
- Same as staging, but with production values

**Protection rules:**
- ✅ Require reviewers: 1-2 people
- ✅ Wait timer: 5 minutes (allows cancellation)
- ✅ Restrict to specific branches: `main`

## Setting Up DigitalOcean Resources

### 1. Create App Platform Apps

**Staging App:**
```bash
doctl apps create --spec spec-staging.yaml
```

**Production App:**
```bash
doctl apps create --spec spec-production.yaml
```

### 2. Create Managed Database

```bash
# Create PostgreSQL cluster
doctl databases create signal-gate-db \
  --engine pg \
  --version 15 \
  --region sgp1 \
  --num-nodes 1 \
  --size db-s-1vcpu-1gb

# Get connection string
doctl databases connection-string signal-gate-db
```

### 3. Create Managed Redis

```bash
doctl databases create signal-gate-redis \
  --engine redis \
  --version 7 \
  --region sgp1 \
  --num-nodes 1 \
  --size redis-1gb

# Get connection string
doctl databases connection-string signal-gate-redis
```

### 4. Create Container Registry

```bash
doctl registry create signal-gate \
  --subscription-tier basic
```

## Generating Secure Secrets

### JWT Secret
```bash
# Generate 256-bit random secret
openssl rand -hex 32
```

### Database Password
```bash
# Generate strong password
openssl rand -base64 24
```

## Testing the Pipeline

### 1. Test Locally
```bash
# Run tests locally
cd backend
npm test

# Build Docker image
docker build -t signal-gate:test .
```

### 2. Test CI/CD
```bash
# Push to develop branch (triggers staging deployment)
git checkout develop
git push origin develop

# Push to main branch (triggers production deployment)
git checkout main
git push origin main
```

### 3. Manual Deployment
```bash
# Trigger manual deployment
gh workflow run deploy.yml -f environment=staging
gh workflow run deploy.yml -f environment=production
```

## Troubleshooting

### Deployment Failed
1. Check GitHub Actions logs
2. Verify all secrets are set correctly
3. Check DigitalOcean App Platform logs
4. Verify Docker image builds locally

### Health Check Failed
1. Verify application starts correctly
2. Check `/health` endpoint responds
3. Review application logs
4. Verify environment variables

### Database Connection Issues
1. Verify DATABASE_URL format
2. Check database credentials
3. Verify network access (private networking)
4. Check database connection limits

## Security Best Practices

1. **Never commit secrets to git**
   - Use GitHub secrets
   - Use `.env` files locally (gitignored)

2. **Rotate secrets regularly**
   - API keys: Every 90 days
   - Database passwords: Every 6 months
   - JWT secret: Annually

3. **Use different credentials per environment**
   - Separate API keys for staging/production
   - Separate databases
   - Separate JWT secrets

4. **Enable audit logging**
   - GitHub audit log
   - DigitalOcean audit log
   - Application audit log

## Cost Optimization

1. **Use testnet for development**
   - Binance testnet: Free
   - DigitalOcean: ~$100/month

2. **Scale resources appropriately**
   - Staging: Smaller instances
   - Production: Production-grade instances

3. **Monitor usage**
   - Set up billing alerts
   - Review monthly costs
   - Remove unused resources

## Support

For issues with:
- **GitHub Actions**: Check https://docs.github.com/en/actions
- **DigitalOcean**: Check https://docs.digitalocean.com/
- **Application**: Check logs in App Platform dashboard
