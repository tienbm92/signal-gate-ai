#!/bin/bash

# =============================================================================
# Signal Gate AI - Local Development Start Script
# =============================================================================
# Usage: ./start-local.sh [--with-tools]
# =============================================================================

set -e

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${BLUE}  Signal Gate AI - Local Development${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"

# Check for --with-tools flag
WITH_TOOLS=false
if [[ "$1" == "--with-tools" ]]; then
    WITH_TOOLS=true
fi

# Check if Docker is running
if ! docker info &> /dev/null; then
    echo -e "${YELLOW}Docker is not running. Starting Docker...${NC}"
    # Try to start Docker Desktop (macOS)
    if [[ "$OSTYPE" == "darwin"* ]]; then
        open -a Docker
        echo -e "${YELLOW}Waiting for Docker to start...${NC}"
        sleep 10
    else
        echo -e "${RED}Please start Docker manually${NC}"
        exit 1
    fi
fi

cd backend

# Check if .env exists
if [ ! -f ../.env ]; then
    echo -e "${YELLOW}Creating .env file from template...${NC}"
    cp ../.env.example ../.env
    echo -e "${GREEN}✓ Created .env file${NC}"
    echo -e "${YELLOW}⚠ Remember to update .env with your API keys!${NC}\n"
fi

# Stop any existing containers
echo -e "${YELLOW}Stopping existing containers...${NC}"
docker-compose down

# Build and start services
echo -e "${YELLOW}Starting services...${NC}"
if [ "$WITH_TOOLS" = true ]; then
    docker-compose --profile tools up -d --build
    echo -e "${GREEN}✓ Started with GUI tools${NC}\n"
else
    docker-compose up -d --build
    echo -e "${GREEN}✓ Started core services${NC}\n"
fi

# Wait for services to be ready
echo -e "${YELLOW}Waiting for services to be ready...${NC}"
sleep 5

# Check service status
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  Service Status${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
docker-compose ps

echo -e "\n${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  Access Points${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "API:          ${GREEN}http://localhost:3101${NC}"
echo -e "Health:       ${GREEN}http://localhost:3101/health${NC}"

if [ "$WITH_TOOLS" = true ]; then
    echo -e "Redis GUI:    ${GREEN}http://localhost:8081${NC}"
    echo -e "Database GUI: ${GREEN}http://localhost:8082${NC}"
    echo -e "              ${YELLOW}(System: PostgreSQL, Server: postgres, User: signal_gate, Pass: signal_gate_pass, DB: signal_gate)${NC}"
fi

echo -e "\n${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  Useful Commands${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
echo -e "View logs:    ${YELLOW}docker-compose logs -f backend${NC}"
echo -e "Stop:         ${YELLOW}docker-compose down${NC}"
echo -e "Restart:      ${YELLOW}docker-compose restart${NC}"
echo -e "Shell:        ${YELLOW}docker-compose exec backend sh${NC}"
echo -e "DB Shell:     ${YELLOW}docker-compose exec postgres psql -U signal_gate -d signal_gate${NC}"

if [ "$WITH_TOOLS" = true ]; then
    echo -e "\n${BLUE}═══════════════════════════════════════════════════════════════${NC}"
    echo -e "${GREEN}  Database Connection${NC}"
    echo -e "${BLUE}═══════════════════════════════════════════════════════════════${NC}"
    echo -e "URL: ${YELLOW}postgresql://signal_gate:signal_gate_pass@localhost:5432/signal_gate${NC}"
    echo -e "Redis: ${YELLOW}redis://localhost:6379${NC}"
fi

echo -e "\n${GREEN}✓ Development environment is ready!${NC}\n"
