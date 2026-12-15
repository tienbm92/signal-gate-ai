#!/bin/bash

# =============================================================================
# Signal Gate AI - Automated Deployment Script
# =============================================================================
# Usage: ./deploy.sh [staging|production]
# =============================================================================

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# =============================================================================
# Configuration
# =============================================================================
ENVIRONMENT=${1:-staging}
REGISTRY_NAME="signal-gate"
IMAGE_NAME="signal-gate-backend"
VERSION=${2:-latest}

echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${BLUE}  Signal Gate AI - Deployment Script${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "Environment: ${GREEN}$ENVIRONMENT${NC}"
echo -e "Image: ${GREEN}$IMAGE_NAME:$VERSION${NC}"
echo -e "Time: $(date '+%Y-%m-%d %H:%M:%S')"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"

# =============================================================================
# Pre-flight Checks
# =============================================================================
echo -e "${YELLOW}[1/6] Running pre-flight checks...${NC}"

# Check if doctl is installed
if ! command -v doctl &> /dev/null; then
    echo -e "${RED}Error: doctl is not installed${NC}"
    echo "Install: brew install doctl (macOS) or snap install doctl (Linux)"
    exit 1
fi

# Check if doctl is authenticated
if ! doctl account get &> /dev/null; then
    echo -e "${RED}Error: doctl is not authenticated${NC}"
    echo "Run: doctl auth init"
    exit 1
fi

# Check if Docker is installed
if ! command -v docker &> /dev/null; then
    echo -e "${RED}Error: Docker is not installed${NC}"
    echo "Install: https://docs.docker.com/get-docker/"
    exit 1
fi

# Check if Docker is running
if ! docker info &> /dev/null; then
    echo -e "${RED}Error: Docker is not running${NC}"
    echo "Start Docker Desktop or Docker daemon"
    exit 1
fi

echo -e "${GREEN}✓ All pre-flight checks passed${NC}\n"

# =============================================================================
# Step 1: Build Docker Image
# =============================================================================
echo -e "${YELLOW}[2/6] Building Docker image...${NC}"

cd backend

# Build image
docker build -t $IMAGE_NAME:$VERSION .

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Docker image built successfully${NC}\n"
else
    echo -e "${RED}✗ Failed to build Docker image${NC}"
    exit 1
fi

# =============================================================================
# Step 2: Push to Container Registry
# =============================================================================
echo -e "${YELLOW}[3/6] Pushing to container registry...${NC}"

# Log in to registry
doctl registry login --expiry-seconds 600

# Tag image
docker tag $IMAGE_NAME:$VERSION registry.digitalocean.com/$REGISTRY_NAME/$IMAGE_NAME:$VERSION
docker tag $IMAGE_NAME:$VERSION registry.digitalocean.com/$REGISTRY_NAME/$IMAGE_NAME:$ENVIRONMENT-latest

# Push image
docker push registry.digitalocean.com/$REGISTRY_NAME/$IMAGE_NAME:$VERSION
docker push registry.digitalocean.com/$REGISTRY_NAME/$IMAGE_NAME:$ENVIRONMENT-latest

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Image pushed to registry${NC}\n"
else
    echo -e "${RED}✗ Failed to push image to registry${NC}"
    exit 1
fi

cd ..

# =============================================================================
# Step 3: Deploy to App Platform
# =============================================================================
echo -e "${YELLOW}[4/6] Deploying to App Platform...${NC}"

# Get app ID based on environment
if [ "$ENVIRONMENT" == "production" ]; then
    APP_ID=${DO_PRODUCTION_APP_ID}
else
    APP_ID=${DO_STAGING_APP_ID}
fi

if [ -z "$APP_ID" ]; then
    echo -e "${YELLOW}⚠ App ID not set. Creating new app...${NC}"

    # Create app spec
    cat > app-spec.yaml <<EOF
name: signal-gate-$ENVIRONMENT
region: sgp1

services:
  - name: backend
    instance_count: 1
    instance_size_slug: basic-xxs

    image:
      registry_type: DOCR
      repository: $REGISTRY_NAME/$IMAGE_NAME
      tag: $ENVIRONMENT-latest

    http_port: 3101

    health_check:
      initial_delay_seconds: 40
      period_seconds: 30
      path: /health

    envs:
      - key: NODE_ENV
        value: $ENVIRONMENT
        scope: RUN_TIME
        type: GENERAL
EOF

    # Create app
    doctl apps create --spec app-spec.yaml

    # Get new app ID
    APP_ID=$(doctl apps list --format ID,Spec.Name --no-header | grep "signal-gate-$ENVIRONMENT" | awk '{print $1}')

    echo -e "${GREEN}✓ App created with ID: $APP_ID${NC}"
    echo -e "${YELLOW}⚠ Don't forget to set secrets in the dashboard!${NC}"
else
    # Update existing app
    doctl apps create-deployment $APP_ID --force-rebuild

    if [ $? -eq 0 ]; then
        echo -e "${GREEN}✓ Deployment triggered${NC}\n"
    else
        echo -e "${RED}✗ Failed to trigger deployment${NC}"
        exit 1
    fi
fi

# =============================================================================
# Step 4: Wait for Deployment
# =============================================================================
echo -e "${YELLOW}[5/6] Waiting for deployment to complete...${NC}"

MAX_WAIT=300  # 5 minutes
WAIT_COUNT=0

while [ $WAIT_COUNT -lt $MAX_WAIT ]; do
    DEPLOYMENT_STATUS=$(doctl apps get $APP_ID --format ActiveDeployment --no-header)

    if [ "$DEPLOYMENT_STATUS" == "active" ]; then
        echo -e "${GREEN}✓ Deployment active${NC}\n"
        break
    fi

    echo -n "."
    sleep 5
    WAIT_COUNT=$((WAIT_COUNT + 5))
done

if [ $WAIT_COUNT -ge $MAX_WAIT ]; then
    echo -e "${RED}✗ Deployment timeout${NC}"
    echo "Check logs: doctl apps logs $APP_ID"
    exit 1
fi

# =============================================================================
# Step 5: Health Check
# =============================================================================
echo -e "${YELLOW}[6/6] Running health checks...${NC}"

# Get app URL
APP_URL=$(doctl apps get $APP_ID --format LiveURL --no-header)

if [ -z "$APP_URL" ]; then
    echo -e "${YELLOW}⚠ Could not get app URL. Check dashboard.${NC}"
else
    # Test health endpoint
    if curl -f -s "$APP_URL/health" > /dev/null; then
        echo -e "${GREEN}✓ Health check passed${NC}"
        echo -e "${GREEN}✓ App URL: $APP_URL${NC}\n"
    else
        echo -e "${YELLOW}⚠ Health check failed. App may still be starting.${NC}"
        echo "Check logs: doctl apps logs $APP_ID --follow"
    fi
fi

# =============================================================================
# Summary
# =============================================================================
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  ✅ Deployment Complete!${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "Environment: ${GREEN}$ENVIRONMENT${NC}"
echo -e "App ID:      ${GREEN}$APP_ID${NC}"
echo -e "App URL:     ${GREEN}$APP_URL${NC}"
echo -e "Image:       ${GREEN}$IMAGE_NAME:$VERSION${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "\nNext steps:"
echo -e "  1. View logs: ${YELLOW}doctl apps logs $APP_ID --follow${NC}"
echo -e "  2. Check app: ${YELLOW}doctl apps get $APP_ID${NC}"
echo -e "  3. Set secrets in DigitalOcean dashboard if not already done"
echo -e "\n"
