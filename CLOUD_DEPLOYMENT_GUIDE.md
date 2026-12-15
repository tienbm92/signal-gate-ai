# 🚀 Signal Gate AI - Cloud Deployment Guide

## 📊 Current State Assessment

### Tech Stack
- **Backend**: Node.js/TypeScript với Express.js
- **Database**: PostgreSQL (primary) + SQLite (legacy)
- **ORM**: Drizzle ORM
- **Process Manager**: PM2
- **Crypto Integration**: CCXT (Binance, Bybit)
- **AI Integration**: Anthropic Claude SDK, MCP Server
- **Notifications**: Discord & Telegram Webhooks
- **Ports**: 3101 (main API), 3002 (MCP/SSE)

### Current Architecture Issues
```
❌ No containerization (Docker)
❌ No CI/CD pipeline
❌ Manual deployment process
❌ No infrastructure as code
❌ SQLite databases mixed with PostgreSQL
❌ Secrets in .env files (not secure)
❌ No monitoring/alerting setup
❌ Single point of failure (single server)
```

---

## 🎯 Recommended Cloud Architecture

### Option 1: AWS (Recommended for Production)
**Best for**: High reliability, scalability, enterprise-grade

```
┌─────────────────────────────────────────────────────────────┐
│                        AWS Architecture                      │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  [Route 53] → [CloudFront CDN] → [Application Load Balancer]│
│                                    ↓                         │
│  [CloudWatch] ← [ECS Fargate Cluster (2+ tasks)]           │
│                                    ↓                         │
│  [RDS PostgreSQL] ← [ElastiCache Redis]                    │
│                                    ↓                         │
│  [Secrets Manager] [S3 for logs] [SNS for alerts]          │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

**Components**:
- **Compute**: ECS Fargate (serverless containers)
- **Database**: RDS PostgreSQL (Multi-AZ)
- **Cache**: ElastiCache Redis
- **Secrets**: AWS Secrets Manager
- **CDN**: CloudFront
- **Monitoring**: CloudWatch + X-Ray
- **CI/CD**: GitHub Actions → ECR → ECS

**Estimated Cost**: $150-300/month (depending on traffic)

---

### Option 2: DigitalOcean (Best for Cost-Performance)
**Best for**: Startups, cost-conscious, simpler setup

```
┌─────────────────────────────────────────────────────────────┐
│                   DigitalOcean Architecture                  │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  [App Platform] or [Droplet + Docker]                       │
│       ↓                                                      │
│  [Managed PostgreSQL]                                        │
│       ↓                                                      │
│  [Managed Redis]                                             │
│       ↓                                                      │
│  [Spaces for logs] [Load Balancer]                          │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

**Components**:
- **Compute**: App Platform (PaaS) hoặc Managed Droplet
- **Database**: Managed PostgreSQL
- **Cache**: Managed Redis
- **Storage**: Spaces (S3-compatible)
- **Monitoring**: Built-in + DigitalOcean Monitoring
- **CI/CD**: GitHub Actions → Container Registry → App Platform

**Estimated Cost**: $80-150/month

---

### Option 3: Google Cloud Platform (GCP)
**Best for**: AI/ML workloads, Kubernetes-native

```
┌─────────────────────────────────────────────────────────────┐
│                      GCP Architecture                        │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  [Cloud Run] (serverless containers)                        │
│       ↓                                                      │
│  [Cloud SQL PostgreSQL]                                      │
│       ↓                                                      │
│  [Memorystore Redis]                                         │
│       ↓                                                      │
│  [Secret Manager] [Cloud Storage] [Cloud Monitoring]        │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

**Components**:
- **Compute**: Cloud Run (serverless)
- **Database**: Cloud SQL PostgreSQL
- **Cache**: Memorystore Redis
- **Secrets**: Secret Manager
- **Monitoring**: Cloud Monitoring + Logging
- **CI/CD**: GitHub Actions → Artifact Registry → Cloud Run

**Estimated Cost**: $120-250/month

---

### Option 4: Hetzner (Best for Budget)
**Best for**: European users, lowest cost, good performance

```
┌─────────────────────────────────────────────────────────────┐
│                     Hetzner Architecture                     │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  [Cloud Server CX31/CPX31]                                  │
│       ↓                                                      │
│  [Docker Compose]                                            │
│  - App Container                                             │
│  - PostgreSQL Container                                      │
│  - Redis Container                                           │
│       ↓                                                      │
│  [Nginx Reverse Proxy]                                       │
│       ↓                                                      │
│  [Let's Encrypt SSL]                                         │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

**Estimated Cost**: €30-60/month

---

## 🏗️ Recommended Solution: DigitalOcean (Balanced)

**Why DigitalOcean?**
- ✅ Good balance of cost and features
- ✅ Simple pricing, no surprise bills
- ✅ Managed PostgreSQL & Redis
- ✅ Good documentation
- ✅ GitHub Actions integration
- ✅ Suitable for trading systems

### Architecture Details

```
Signal Gate AI - DigitalOcean Deployment
═══════════════════════════════════════════════════════════

[GitHub] → [GitHub Actions] → [DigitalOcean Container Registry]
                                    ↓
                            [App Platform / Droplet]
                                    ↓
                    ┌───────────────┴───────────────┐
                    ↓                               ↓
            [Managed PostgreSQL]            [Managed Redis]
            (db-s-1vcpu-1gb)                (redis-1gb)
                    ↓                               ↓
            └───────────────┬───────────────┘
                            ↓
                    [Load Balancer]
                            ↓
                    [Domain + SSL]
```

**Resource Sizing**:
- **App**: 2GB RAM, 1 vCPU (minimum)
- **Database**: 1GB RAM, 1 vCPU, 20GB storage
- **Redis**: 1GB RAM
- **Total**: ~$100-120/month

---

## 📦 Implementation Plan

### Phase 1: Containerization (Week 1)
1. ✅ Create Dockerfile for backend
2. ✅ Create docker-compose.yml for local development
3. ✅ Migrate SQLite data to PostgreSQL
4. ✅ Externalize all configs to environment variables
5. ✅ Create multi-stage build for optimized images

### Phase 2: CI/CD Pipeline (Week 1)
1. ✅ Set up GitHub Actions workflow
2. ✅ Automated testing on PR
3. ✅ Build and push Docker images
4. ✅ Automated deployment to staging
5. ✅ Manual approval for production

### Phase 3: Infrastructure Setup (Week 2)
1. ✅ Provision DigitalOcean resources
2. ✅ Set up managed PostgreSQL
3. ✅ Set up managed Redis
4. ✅ Configure networking and firewalls
5. ✅ Set up domain and SSL

### Phase 4: Deployment & Migration (Week 2)
1. ✅ Deploy to staging environment
2. ✅ Test all integrations
3. ✅ Migrate production data
4. ✅ Deploy to production
5. ✅ Set up monitoring and alerts

### Phase 5: Monitoring & Optimization (Week 3)
1. ✅ Set up logging aggregation
2. ✅ Configure monitoring dashboards
3. ✅ Set up alerting (Discord/Email)
4. ✅ Performance tuning
5. ✅ Backup and disaster recovery

---

## 🔐 Security Best Practices

### Secrets Management
```bash
# ❌ BAD - Never do this
Hardcode API keys in code
Commit .env files to git
Use weak JWT secrets

# ✅ GOOD
Use DigitalOcean Secrets Manager or AWS Secrets Manager
Rotate secrets every 90 days
Use strong random secrets (256-bit)
Enable secret audit logging
```

### Network Security
```bash
# Firewall Rules
- Allow only 443 (HTTPS) from internet
- Allow 22 (SSH) only from specific IPs
- Allow internal communication between services
- Block all other inbound traffic

# Database Security
- No public access to database
- Use private networking
- Enable encryption at rest
- Regular automated backups
```

### API Security
```bash
- Rate limiting (100 req/min per IP)
- API key authentication
- CORS whitelist specific domains
- HTTPS only (redirect HTTP → HTTPS)
- JWT token rotation
- Request size limits
```

---

## 📊 Monitoring & Alerting

### Key Metrics to Monitor
```yaml
Application:
  - Request rate & latency
  - Error rate (5xx responses)
  - CPU & memory usage
  - Active connections
  - Queue length

Database:
  - Query performance
  - Connection pool usage
  - Replication lag
  - Storage usage
  - Deadlocks

Trading:
  - Position P&L
  - Open positions count
  - Prediction accuracy
  - Exchange API latency
  - Failed trades

Infrastructure:
  - Container restarts
  - OOM kills
  - Network errors
  - Disk I/O
  - SSL certificate expiry
```

### Alert Thresholds
```yaml
Critical (Immediate):
  - Service down for > 1 minute
  - Database connection failures
  - OOM kills
  - Trading errors > 5%

Warning (15 min):
  - CPU > 80% for 5 minutes
  - Memory > 85% for 5 minutes
  - Error rate > 2%
  - Latency p95 > 2s

Info (Daily):
  - Daily P&L report
  - Resource usage trends
  - Failed login attempts
```

---

## 💰 Cost Estimation

### DigitalOcean Pricing (Monthly)
```
App Platform (Basic):
  - 2GB RAM, 1 vCPU: $12/month
  - 2 containers: $24/month

Managed PostgreSQL:
  - 1GB RAM, 1 vCPU, 20GB: $15/month

Managed Redis:
  - 1GB RAM: $15/month

Container Registry:
  - $5/month (unlimited bandwidth)

Load Balancer:
  - $12/month

Monitoring:
  - $7/month (basic)

Bandwidth:
  - First 1TB: Included
  - Additional: $0.01/GB

Total: ~$80-120/month
```

### AWS Pricing (Monthly) - For Comparison
```
ECS Fargate:
  - 0.5 vCPU, 1GB RAM: $30/month
  - 2 tasks: $60/month

RDS PostgreSQL:
  - db.t3.small (2GB RAM): $50/month

ElastiCache Redis:
  - cache.t3.small: $40/month

ALB: $16/month
CloudWatch: $10/month
Secrets Manager: $5/month

Total: ~$180-250/month
```

---

## 🛠️ Implementation Steps

### Step 1: Create Dockerfile
```dockerfile
# Multi-stage build for optimized image
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run compile

FROM node:20-alpine
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
EXPOSE 3101
CMD ["node", "dist/index.js"]
```

### Step 2: Create docker-compose.yml
```yaml
version: '3.8'
services:
  backend:
    build: .
    ports:
      - "3101:3101"
    environment:
      - NODE_ENV=production
      - DATABASE_URL=postgresql://user:pass@db:5432/signal_gate
      - REDIS_URL=redis://redis:6379
    depends_on:
      - db
      - redis
  
  db:
    image: postgres:15-alpine
    environment:
      - POSTGRES_USER=user
      - POSTGRES_PASSWORD=pass
      - POSTGRES_DB=signal_gate
    volumes:
      - pgdata:/var/lib/postgresql/data
  
  redis:
    image: redis:7-alpine
    volumes:
      - redisdata:/data

volumes:
  pgdata:
  redisdata:
```

### Step 3: GitHub Actions Workflow
```yaml
name: Deploy to Production
on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      
      - name: Build and test
        run: |
          npm ci
          npm test
          npm run compile
      
      - name: Build Docker image
        run: docker build -t signal-gate:${{ github.sha }} .
      
      - name: Push to registry
        run: |
          docker tag signal-gate:${{ github.sha }} registry.digitalocean.com/signal-gate:${{ github.sha }}
          docker push registry.digitalocean.com/signal-gate:${{ github.sha }}
      
      - name: Deploy to App Platform
        run: doctl apps create-deployment $APP_ID
```

---

## 🔄 Database Migration Strategy

### Current State
```
SQLite (app_factory.db, signal_gate.db) → PostgreSQL
```

### Migration Steps
1. **Export SQLite data**
   ```bash
   sqlite3 signal_gate.db .dump > data.sql
   ```

2. **Transform schema**
   - Convert SQLite types to PostgreSQL
   - Update foreign keys
   - Add indexes

3. **Import to PostgreSQL**
   ```bash
   psql $DATABASE_URL < data.sql
   ```

4. **Verify data integrity**
   - Row counts match
   - Foreign key constraints valid
   - Indexes created

5. **Update application code**
   - Remove SQLite dependencies
   - Update connection strings
   - Test all queries

---

## 🚀 Deployment Checklist

### Pre-Deployment
- [ ] All tests passing
- [ ] Docker image built and tested locally
- [ ] Environment variables documented
- [ ] Database backup created
- [ ] Rollback plan documented

### Deployment
- [ ] Deploy to staging first
- [ ] Run smoke tests
- [ ] Verify all integrations
- [ ] Check logs for errors
- [ ] Monitor resource usage

### Post-Deployment
- [ ] Verify production health
- [ ] Test critical user flows
- [ ] Monitor for 1 hour
- [ ] Update documentation
- [ ] Notify team

---

## 📈 Scaling Strategy

### Vertical Scaling (Short-term)
```
When to scale:
- CPU > 70% consistently
- Memory > 80% consistently
- Response time > 2s

How to scale:
- Increase container size (2GB → 4GB RAM)
- Increase database size (1GB → 2GB RAM)
- Add more vCPUs
```

### Horizontal Scaling (Long-term)
```
When to scale:
- Single instance can't handle load
- Need high availability
- Geographic distribution

How to scale:
- Add more container replicas
- Use load balancer
- Implement read replicas for database
- Add CDN for static assets
```

---

## 🆘 Disaster Recovery

### Backup Strategy
```yaml
Database:
  - Automated daily backups (DigitalOcean)
  - Weekly off-site backups (S3/Backblaze)
  - Retention: 30 days

Application:
  - Docker images in registry
  - Infrastructure as Code (Terraform)
  - Configuration in git

Logs:
  - Centralized logging (Datadog/LogDNA)
  - 7-day retention in app
  - 90-day archive in S3
```

### Recovery Procedures
```bash
# Database restore
doctl databases restore $DB_ID --backup-timestamp "2026-08-16T12:00:00Z"

# App rollback
doctl apps create-deployment $APP_ID --force-rebuild

# Full recovery
terraform apply  # Recreate infrastructure
doctl databases restore $DB_ID  # Restore database
doctl apps create-deployment $APP_ID  # Deploy app
```

---

## 📚 Resources & Next Steps

### Immediate Actions (This Week)
1. **Create Docker setup** - See Phase 1
2. **Set up CI/CD** - See Phase 2
3. **Test locally with Docker Compose**
4. **Prepare DigitalOcean account**

### Week 2
1. **Provision infrastructure**
2. **Migrate database**
3. **Deploy to staging**
4. **Test thoroughly**

### Week 3
1. **Deploy to production**
2. **Set up monitoring**
3. **Configure alerts**
4. **Document runbooks**

### Helpful Links
- [DigitalOcean Documentation](https://docs.digitalocean.com/)
- [Docker Best Practices](https://docs.docker.com/develop/develop-images/dockerfile_best-practices/)
- [GitHub Actions](https://docs.github.com/en/actions)
- [Node.js Production Checklist](https://nodejs.org/en/docs/guides/nodejs-docker-webapp/)

---

## 🤝 Support & Questions

If you need help with implementation:
1. Review this guide thoroughly
2. Start with Docker containerization
3. Test locally before cloud deployment
4. Use staging environment for validation
5. Monitor closely after production deployment

**Estimated Implementation Time**: 2-3 weeks
**Estimated Cost**: $100-150/month (DigitalOcean)
**Risk Level**: Medium (trading system requires careful testing)

---

*Last Updated: 2026-08-16*
*Author: Claude Code Assistant*
