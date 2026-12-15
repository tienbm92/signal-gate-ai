# =============================================================================
# Staging Environment Configuration
# =============================================================================
# Usage: terraform apply -var-file=staging.tfvars
# =============================================================================

environment          = "staging"
project_name         = "signal-gate"
region               = "sgp1"

# Resource sizing (smaller for staging)
db_size              = "db-s-1vcpu-1gb"
redis_size           = "redis-1gb"
app_size             = "basic-xxs"
app_instance_count   = 1

# Note: do_token should be set via environment variable
# export TF_VAR_do_token=your_digitalocean_token
