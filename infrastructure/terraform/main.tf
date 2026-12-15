# =============================================================================
# Signal Gate AI - Terraform Configuration
# =============================================================================
# DigitalOcean Infrastructure as Code
# =============================================================================

terraform {
  required_version = ">= 1.0"

  required_providers {
    digitalocean = {
      source  = "digitalocean/digitalocean"
      version = "~> 2.0"
    }
  }

  # Remote state storage (optional but recommended)
  backend "s3" {
    bucket = "signal-gate-terraform-state"
    key    = "infrastructure/terraform.tfstate"
    region = "us-east-1"
  }
}

# =============================================================================
# Provider Configuration
# =============================================================================
provider "digitalocean" {
  token = var.do_token
}

# =============================================================================
# Variables
# =============================================================================
variable "do_token" {
  description = "DigitalOcean API token"
  type        = string
  sensitive   = true
}

variable "project_name" {
  description = "Project name for resource tagging"
  type        = string
  default     = "signal-gate"
}

variable "environment" {
  description = "Environment (staging/production)"
  type        = string
  default     = "staging"
}

variable "region" {
  description = "DigitalOcean region"
  type        = string
  default     = "sgp1"
}

variable "db_size" {
  description = "Database size"
  type        = string
  default     = "db-s-1vcpu-1gb"
}

variable "redis_size" {
  description = "Redis size"
  type        = string
  default     = "redis-1gb"
}

variable "app_size" {
  description = "App instance size"
  type        = string
  default     = "basic-xxs"
}

variable "app_instance_count" {
  description = "Number of app instances"
  type        = number
  default     = 1
}

# =============================================================================
# Container Registry
# =============================================================================
resource "digitalocean_container_registry" "registry" {
  name                   = var.project_name
  subscription_tier_slug = "basic"
  region                 = var.region
}

# =============================================================================
# Managed PostgreSQL Database
# =============================================================================
resource "digitalocean_database_cluster" "postgres" {
  name       = "${var.project_name}-db-${var.environment}"
  engine     = "pg"
  version    = "15"
  size       = var.db_size
  region     = var.region
  node_count = 1

  maintenance_window {
    day  = "sunday"
    hour = "02:00"
  }

  tags = [
    var.project_name,
    var.environment,
    "managed-database"
  ]
}

# Create database
resource "digitalocean_database_db" "signal_gate_db" {
  cluster_id = digitalocean_database_cluster.postgres.id
  name       = "signal_gate"
}

# Create database user
resource "digitalocean_database_user" "app_user" {
  cluster_id = digitalocean_database_cluster.postgres.id
  name       = "signal_gate_user"
}

# =============================================================================
# Managed Redis
# =============================================================================
resource "digitalocean_database_cluster" "redis" {
  name       = "${var.project_name}-redis-${var.environment}"
  engine     = "redis"
  version    = "7"
  size       = var.redis_size
  region     = var.region
  node_count = 1

  maintenance_window {
    day  = "sunday"
    hour = "02:00"
  }

  tags = [
    var.project_name,
    var.environment,
    "managed-cache"
  ]
}

# =============================================================================
# App Platform Application
# =============================================================================
resource "digitalocean_app" "signal_gate" {
  spec {
    name = "${var.project_name}-${var.environment}"

    # Backend service
    service {
      name               = "backend"
      instance_count     = var.app_instance_count
      instance_size_slug = var.app_size

      # Docker image
      image {
        registry_type = "DOCR"
        repository    = digitalocean_container_registry.registry.name
        tag           = var.environment == "production" ? "latest" : "staging-latest"
      }

      # HTTP routes
      http_port = 3101

      # Health check
      health_check {
        initial_delay_seconds = 40
        period_seconds        = 30
        timeout_seconds       = 10
        success_threshold     = 1
        failure_threshold     = 3
        path                  = "/health"
      }

      # Environment variables
      env {
        key   = "NODE_ENV"
        value = var.environment
        scope = "RUN_TIME"
        type  = "GENERAL"
      }

      env {
        key   = "DATABASE_URL"
        value = digitalocean_database_cluster.postgres.uri
        scope = "RUN_TIME"
        type  = "SECRET"
      }

      env {
        key   = "REDIS_URL"
        value = digitalocean_database_cluster.redis.uri
        scope = "RUN_TIME"
        type  = "SECRET"
      }

      # Note: Add other secrets via DigitalOcean dashboard or doctl
      # BINANCE_API_KEY, BINANCE_API_SECRET, JWT_SECRET, etc.

      # Resources
      instance_size_slug = var.app_size

      # Auto-scaling (optional)
      # autoscaling {
      #   min_instance_count = 1
      #   max_instance_count = 3
      #   metrics {
      #         {
      #           cpu {
      #             percent = 75
      #           }
      #         }
      #   }
      # }
    }

    # Ingress rules
    ingress {
      rule {
        match {
          path {
            prefix = "/"
          }
        }
        component {
          name = "backend"
        }
      }
    }

    # Region
    region = var.region

    # Domain (optional)
    # domain {
    #   name = var.environment == "production" ? "api.signal-gate.ai" : "staging.signal-gate.ai"
    #   type = "PRIMARY"
    # }
  }

  tags = [
    var.project_name,
    var.environment
  ]
}

# =============================================================================
# Outputs
# =============================================================================
output "app_id" {
  description = "App Platform application ID"
  value       = digitalocean_app.signal_gate.id
}

output "app_url" {
  description = "App Platform application URL"
  value       = digitalocean_app.signal_gate.live_url
}

output "database_id" {
  description = "PostgreSQL database cluster ID"
  value       = digitalocean_database_cluster.postgres.id
}

output "database_uri" {
  description = "PostgreSQL connection URI"
  value       = digitalocean_database_cluster.postgres.uri
  sensitive   = true
}

output "redis_id" {
  description = "Redis database cluster ID"
  value       = digitalocean_database_cluster.redis.id
}

output "redis_uri" {
  description = "Redis connection URI"
  value       = digitalocean_database_cluster.redis.uri
  sensitive   = true
}

output "registry_endpoint" {
  description = "Container registry endpoint"
  value       = digitalocean_container_registry.registry.endpoint
}
