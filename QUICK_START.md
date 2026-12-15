# 🚀 Quick Start Deployment Guide

Get Signal Gate AI deployed to the cloud in 30 minutes!

## 📋 Prerequisites

- [ ] Docker Desktop installed
- [ ] DigitalOcean account (or AWS/GCP)
- [ ] GitHub repository access
- [ ] Domain name (optional)

## 🎯 Deployment Options

### Option 1: Local Development with Docker (5 minutes)
Best for: Testing, development, learning

```bash
# 1. Clone repository
git clone <repo-url>
cd signal-gate-ai/backend

# 2. Copy environment file
cp ../.env.example ../.env
# Edit ../.env with your API keys

# 3. Start services
docker-compose up -d

# 4. Check status
docker-compose ps
curl http://localhost:3101/health

# 5. View logs
docker-compose logs -f backend
```

**Access**:
- API: http://localhost:3101
- Redis GUI: http://localhost:8081 (with `--profile tools`)
- Database GUI: http://localhost:8082 (with `--profile tools`)

---

### Option 2: DigitalOcean App Platform (30 minutes)
Best for: Production, managed infrastructure

#### Step 1: Prepare (5 minutes)

```bash
# 1. Install doctl CLI
brew install doctl  # macOS
# or: snap install doctl  # Linux

# 2. Authenticate
doctl auth init

# 3. Create container registry
doctl registry create signal-gate --subscription-tier basic

# 4. Log in to registry
doctl registry login
```

#### Step 2: Build & Push (10 minutes)

```bash
# 1. Build Docker image
cd backend
docker build -t signal-gate-backend:v1.0.0 .

# 2. Tag for registry
docker tag signal-gate-backend:v1.0.0 registry.digitalocean.com/signal-gate/signal-gate-backend:v1.0.0
docker tag signal-gate-backend:v1.0.0 registry.digitalocean.com/signal-gate/signal-gate-backend:latest

# 3. Push to registry
docker push registry.digitalocean.com/signal-gate/signal-gate-backend:v1.0.0
docker push registry.digitalocean.com/signal-gate/signal-gate-backend:latest
```

#### Step 3: Create Database (10 minutes)

```bash
# 1. Create PostgreSQL
doctl databases create signal-gate-db \
  --engine pg \
  --version 15 \
  --region sgp1 \
  --num-nodes 1 \
  --size db-s-1vcpu-1gb

# 2. Wait for database to be ready (~5 minutes)
doctl databases get signal-gate-db

# 3. Get connection string
DB_URL=$(doctl databases connection-string signal-gate-db)
echo "Database URL: $DB_URL"

# 4. Create Redis
doctl databases create signal-gate-redis \
  --engine redis \
  --version 7 \
  --region sgp1 \
  --num-nodes 1 \
  --size redis-1gb

# 5. Get Redis URL
REDIS_URL=$(doctl databases connection-string signal-gate-redis)
echo "Redis URL: $REDIS_URL"
```

#### Step 4: Deploy App (10 minutes)

Create `app-spec.yaml`:

```yaml
name: signal-gate-production
region: sgp1

services:
  - name: backend
    instance_count: 1
    instance_size_slug: professional-xs
    
    image:
      registry_type: DOCR
      repository: signal-gate/signal-gate-backend
      tag: latest
    
    http_port: 3101
    
    health_check:
      initial_delay_seconds: 40
      period_seconds: 30
      path: /health
    
    envs:
      - key: NODE_ENV
        value: production
        scope: RUN_TIME
        type: GENERAL
      
      - key: DATABASE_URL
        value: ${db.URL}
        scope: RUN_TIME
        type: SECRET
      
      - key: REDIS_URL
        value: ${redis.URL}
        scope: RUN_TIME
        type: SECRET
      
      # Add your secrets here
      - key: BINANCE_API_KEY
        scope: RUN_TIME
        type: SECRET
      
      - key: JWT_SECRET
        scope: RUN_TIME
        type: SECRET

databases:
  - name: db
    engine: PG
    version: "15"
    production: true
  
  - name: redis
    engine: REDIS
    version: "7"
    production: true
```

Deploy:

```bash
# 1. Create app
doctl apps create --spec app-spec.yaml

# 2. Get app ID
APP_ID=$(doctl apps list --format ID --no-header)
echo "App ID: $APP_ID"

# 3. Set secrets via dashboard or doctl
doctl apps update $APP_ID --env BINANCE_API_KEY=your_key,BINANCE_API_SECRET=your_secret,JWT_SECRET=your_jwt_secret

# 4. Monitor deployment
doctl apps get $APP_ID
doctl apps logs $APP_ID --follow

# 5. Get app URL
doctl apps get $APP_ID --format LiveURL --no-header
```

#### Step 5: Verify (5 minutes)

```bash
# Get app URL
APP_URL=$(doctl apps get $APP_ID --format LiveURL --no-header)

# Test health endpoint
curl $APP_URL/health

# Test balance endpoint
curl $APP_URL/balance
```

✅ **Done!** Your app is live!

---

### Option 3: Terraform (Infrastructure as Code)

Best for: Reproducible infrastructure, team collaboration

```bash
# 1. Install Terraform
brew install terraform  # macOS

# 2. Set up authentication
export TF_VAR_do_token=your_digitalocean_token

# 3. Initialize
cd infrastructure/terraform
terraform init

# 4. Plan staging
terraform plan -var-file=staging.tfvars -out=staging.plan

# 5. Apply staging
terraform apply staging.plan

# 6. Get outputs
terraform output app_url
```

See [Terraform Guide](infrastructure/terraform/DEPLOYMENT_GUIDE.md) for details.

---

## 🔐 Environment Variables

### Required Variables

```bash
# Database
DATABASE_URL=postgresql://user:pass@host:5432/signal_gate

# Redis (optional but recommended)
REDIS_URL=redis://host:6379

# Exchange API
BINANCE_API_KEY=your_api_key
BINANCE_API_SECRET=your_api_secret
BINANCE_TESTNET=true  # false for production

# JWT Authentication
JWT_SECRET=your_256_bit_random_secret

# Notifications (optional)
DISCORD_WEBHOOK_SIGNALS=https://discord.com/api/webhooks/...
DISCORD_WEBHOOK_MONITOR=https://discord.com/api/webhooks/...
TELEGRAM_BOT_TOKEN=your_bot_token
```

### Generate Secure Secrets

```bash
# Generate JWT secret
openssl rand -hex 32

# Generate database password
openssl rand -base64 24
```

---

## 📊 Monitoring & Logs

### DigitalOcean App Platform

```bash
# View logs
doctl apps logs <app-id> --follow

# View specific component logs
doctl apps logs <app-id> --component backend --follow

# Get app metrics
doctl apps get <app-id>
```

### Local Development

```bash
# Docker logs
docker-compose logs -f backend

# Database logs
docker-compose logs -f postgres

# Redis logs
docker-compose logs -f redis
```

---

## 🔄 Updating Application

### Manual Update

```bash
# 1. Build new image
docker build -t signal-gate-backend:v1.1.0 .

# 2. Push to registry
docker tag signal-gate-backend:v1.1.0 registry.digitalocean.com/signal-gate/signal-gate-backend:v1.1.0
docker push registry.digitalocean.com/signal-gate/signal-gate-backend:v1.1.0

# 3. Update app
doctl apps create-deployment <app-id> --force-rebuild
```

### Automated Update (GitHub Actions)

Push to `main` branch → Automatic deployment!

See [.github/workflows/deploy.yml](.github/workflows/deploy.yml)

---

## 🆘 Troubleshooting

### Container Won't Start

```bash
# Check logs
docker-compose logs backend

# Check health
curl http://localhost:3101/health

# Restart container
docker-compose restart backend
```

### Database Connection Failed

```bash
# Test database connection
docker-compose exec postgres psql -U signal_gate -d signal_gate

# Check DATABASE_URL format
# postgresql://user:pass@host:port/dbname
```

### Port Already in Use

```bash
# Find process using port
lsof -i :3101

# Kill process
kill -9 <PID>

# Or change port in docker-compose.yml
```

### Out of Memory

```bash
# Check memory usage
docker stats

# Increase memory limit in docker-compose.yml
# Deploy:
#   resources:
#     limits:
#       memory: 4G
```

---

## 📚 Next Steps

1. **Set up CI/CD**: See [CI/CD Guide](.github/ENVIRONMENT_SETUP.md)
2. **Configure monitoring**: Add Discord/Telegram alerts
3. **Set up backups**: Enable automated database backups
4. **Add domain**: Configure custom domain with SSL
5. **Scale up**: Increase resources as needed

---

## 💰 Cost Summary

### Local Development
- **Cost**: $0
- **Use**: Testing, development

### DigitalOcean (Staging)
- **App Platform**: $12/month
- **PostgreSQL**: $15/month
- **Redis**: $15/month
- **Container Registry**: $5/month
- **Total**: ~$47/month

### DigitalOcean (Production)
- **App Platform** (2 instances): $48/month
- **PostgreSQL**: $60/month
- **Redis**: $30/month
- **Container Registry**: $5/month
- **Total**: ~$143/month

---

## 🎓 Learning Resources

- [Docker Documentation](https://docs.docker.com/)
- [DigitalOcean App Platform](https://docs.digitalocean.com/products/app-platform/)
- [Terraform Documentation](https://www.terraform.io/docs)
- [Node.js Production Best Practices](https://nodejs.org/en/docs/guides/nodejs-docker-webapp/)

---

## ✅ Deployment Checklist

### Pre-Deployment
- [ ] All tests passing
- [ ] Environment variables configured
- [ ] Database backup created
- [ ] Secrets securely stored
- [ ] Docker image tested locally

### Deployment
- [ ] Infrastructure provisioned
- [ ] Database initialized
- [ ] Application deployed
- [ ] Health checks passing
- [ ] Logs reviewed

### Post-Deployment
- [ ] End-to-end tests passing
- [ ] Monitoring configured
- [ ] Alerts set up
- [ ] Documentation updated
- [ ] Team notified

---

**Need Help?**
- Check [Full Deployment Guide](CLOUD_DEPLOYMENT_GUIDE.md)
- Review [Terraform Guide](infrastructure/terraform/DEPLOYMENT_GUIDE.md)
- See [Environment Setup](.github/ENVIRONMENT_SETUP.md)

🚀 **Happy Deploying!**
