# =============================================================================
# Production Environment Configuration
# =============================================================================
# Usage: terraform apply -var-file=production.tfvars
# =============================================================================

environment          = "production"
project_name         = "signal-gate"
region               = "sgp1"

# Resource sizing (larger for production)
db_size              = "db-s-2vcpu-4gb"
redis_size           = "redis-2gb"
app_size             = "professional-xs"
app_instance_count   = 2

# Note: do_token should be set via environment variable
# export TF_VAR_do_token=your_digitalocean_token
