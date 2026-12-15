# Terraform Infrastructure Deployment Guide

This guide explains how to use Terraform to provision and manage the Signal Gate AI infrastructure on DigitalOcean.

## Prerequisites

1. **Terraform** >= 1.0 installed
   ```bash
   brew install terraform  # macOS
   # or download from https://www.terraform.io/downloads
   ```

2. **DigitalOcean API Token**
   - Generate at: https://cloud.digitalocean.com/account/api/tokens
   - Required scopes: Read, Write

3. **AWS CLI** (for S3 backend - optional)
   - For storing Terraform state remotely
   - Configure with `aws configure`

## Directory Structure

```
infrastructure/terraform/
├── main.tf                 # Main Terraform configuration
├── staging.tfvars         # Staging environment variables
├── production.tfvars      # Production environment variables
└── README.md             # This file
```

## Quick Start

### 1. Set Up Authentication

```bash
# Set DigitalOcean token as environment variable
export TF_VAR_do_token=your_digitalocean_api_token

# Verify it's set
echo $TF_VAR_do_token
```

### 2. Initialize Terraform

```bash
cd infrastructure/terraform
terraform init
```

This will:
- Download required providers
- Set up backend (if configured)
- Initialize modules

### 3. Plan Infrastructure

**For Staging:**
```bash
terraform plan -var-file=staging.tfvars -out=staging.plan
```

**For Production:**
```bash
terraform plan -var-file=production.tfvars -out=production.plan
```

Review the plan carefully! It shows what resources will be created.

### 4. Apply Infrastructure

**For Staging:**
```bash
terraform apply staging.plan
```

**For Production:**
```bash
terraform apply production.plan
```

Type `yes` when prompted to confirm.

### 5. Get Outputs

```bash
# Get all outputs
terraform output

# Get specific output
terraform output app_url
terraform output database_uri
```

## Provisioned Resources

### Staging Environment
- **Container Registry**: Basic tier ($5/month)
- **PostgreSQL**: 1 vCPU, 1GB RAM, 1 node ($15/month)
- **Redis**: 1GB RAM, 1 node ($15/month)
- **App Platform**: Basic XXS, 1 instance ($12/month)
- **Total**: ~$47/month

### Production Environment
- **Container Registry**: Basic tier ($5/month)
- **PostgreSQL**: 2 vCPU, 4GB RAM, 1 node ($60/month)
- **Redis**: 2GB RAM, 1 node ($30/month)
- **App Platform**: Professional XS, 2 instances ($48/month)
- **Total**: ~$143/month

## Managing Infrastructure

### View Current State

```bash
# List all resources
terraform state list

# Show specific resource
terraform state show digitalocean_app.signal_gate
```

### Modify Infrastructure

1. Edit `main.tf` or `.tfvars` files
2. Run `terraform plan` to see changes
3. Run `terraform apply` to apply changes

### Destroy Infrastructure

**⚠️ WARNING: This will delete all resources!**

```bash
# Staging
terraform destroy -var-file=staging.tfvars

# Production
terraform destroy -var-file=production.tfvars
```

## Adding Secrets

Terraform creates the infrastructure, but secrets must be added separately:

### Via DigitalOcean Dashboard

1. Go to App Platform → Your App → Settings
2. Scroll to "Environment Variables"
3. Click "Edit"
4. Add secrets:
   - `BINANCE_API_KEY`
   - `BINANCE_API_SECRET`
   - `JWT_SECRET`
   - `DISCORD_WEBHOOK_SIGNALS`
   - etc.

### Via doctl CLI

```bash
# List current env vars
doctl apps get <app-id> --format Env

# Update env vars
doctl apps update <app-id> --env BINANCE_API_KEY=xxx,BINANCE_API_SECRET=yyy
```

### Via GitHub Actions

Secrets are automatically injected from GitHub repository secrets during deployment.

## State Management

### Local State (Default)

Terraform state is stored locally in `terraform.tfstate`.

**Pros**: Simple, no additional setup
**Cons**: Not suitable for team collaboration, risk of state loss

### Remote State (Recommended)

Configure S3 backend in `main.tf`:

```hcl
terraform {
  backend "s3" {
    bucket = "signal-gate-terraform-state"
    key    = "infrastructure/terraform.tfstate"
    region = "us-east-1"
  }
}
```

**Pros**: Team collaboration, state locking, backup
**Cons**: Requires AWS account and setup

### State Locking

Prevent concurrent modifications:

```bash
# Force unlock (use with caution)
terraform force-unlock <lock-id>
```

## Best Practices

### 1. Use Workspaces for Environments

Instead of separate `.tfvars` files:

```bash
# Create workspaces
terraform workspace new staging
terraform workspace new production

# Switch workspace
terraform workspace select staging

# Apply with workspace
terraform apply
```

### 2. Tag All Resources

All resources should have tags:

```hcl
tags = [
  var.project_name,
  var.environment,
  "managed-by-terraform"
]
```

### 3. Use Variables for Configuration

Never hardcode values. Use variables:

```hcl
variable "db_size" {
  description = "Database size"
  type        = string
  default     = "db-s-1vcpu-1gb"
}
```

### 4. Enable State Versioning

If using S3 backend:

```hcl
terraform {
  backend "s3" {
    bucket = "signal-gate-terraform-state"
    key    = "infrastructure/terraform.tfstate"
    region = "us-east-1"
    
    dynamodb_table = "terraform-locks"  # State locking
    encrypt        = true                # Encryption at rest
  }
}
```

### 5. Review Plans Carefully

Always review `terraform plan` output before applying:

```bash
# Save plan to file
terraform plan -out=myplan.plan

# Review
terraform show myplan.plan

# Apply if looks good
terraform apply myplan.plan
```

## Troubleshooting

### Provider Authentication Failed

```bash
# Verify token
curl -X GET https://api.digitalocean.com/v2/account \
  -H "Authorization: Bearer $TF_VAR_do_token"
```

### State Locked

```bash
# Check lock status
terraform state list

# Force unlock (if you're sure no one else is working)
terraform force-unlock <lock-id>
```

### Resource Creation Failed

1. Check DigitalOcean API limits
2. Verify region availability
3. Check resource quotas
4. Review Terraform logs: `TF_LOG=DEBUG terraform apply`

### Import Existing Resources

If resources were created manually:

```bash
# Import existing database
terraform import digitalocean_database_cluster.postgres <database-cluster-id>

# Import existing app
terraform import digitalocean_app.signal_gate <app-id>
```

## Cost Optimization

### Right-Sizing

**Staging:**
- Use smallest instance sizes
- Single node for databases
- Auto-scaling disabled

**Production:**
- Right-size based on actual usage
- Consider reserved instances for long-term savings
- Enable auto-scaling for variable load

### Resource Cleanup

```bash
# Find unused resources
doctl compute droplet list
doctl databases list
doctl apps list

# Delete unused resources
terraform destroy -var-file=staging.tfvars
```

### Monitoring Costs

```bash
# Check billing
doctl account get

# Set up billing alerts in DigitalOcean dashboard
```

## Security Considerations

### 1. Protect State Files

State files contain sensitive data (passwords, keys):

- Never commit `terraform.tfstate` to git
- Use remote state with encryption
- Restrict access to state storage

### 2. Use Secrets Management

Don't store secrets in Terraform:

```hcl
# ❌ BAD
resource "digitalocean_app" "signal_gate" {
  spec {
    service {
      env {
        key   = "API_KEY"
        value = "actual-secret-key"  # Exposed in state!
      }
    }
  }
}

# ✅ GOOD
resource "digitalocean_app" "signal_gate" {
  spec {
    service {
      env {
        key   = "API_KEY"
        value = var.api_key  # From secure source
        type  = "SECRET"
      }
    }
  }
}
```

### 3. Enable Audit Logging

- DigitalOcean audit logging
- Terraform Cloud audit logging (if using)
- Application audit logging

### 4. Network Security

- Use private networking between services
- Restrict database access to app only
- Enable SSL/TLS for all connections

## CI/CD Integration

### GitHub Actions Example

```yaml
name: Terraform Deploy
on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  terraform:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      
      - name: Setup Terraform
        uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: 1.5.0
      
      - name: Terraform Init
        run: terraform init
        working-directory: infrastructure/terraform
        env:
          TF_VAR_do_token: ${{ secrets.DIGITALOCEAN_ACCESS_TOKEN }}
      
      - name: Terraform Plan
        run: terraform plan -var-file=production.tfvars
        working-directory: infrastructure/terraform
        env:
          TF_VAR_do_token: ${{ secrets.DIGITALOCEAN_ACCESS_TOKEN }}
      
      - name: Terraform Apply
        if: github.ref == 'refs/heads/main'
        run: terraform apply -auto-approve -var-file=production.tfvars
        working-directory: infrastructure/terraform
        env:
          TF_VAR_do_token: ${{ secrets.DIGITALOCEAN_ACCESS_TOKEN }}
```

## Support & Resources

- **Terraform Docs**: https://www.terraform.io/docs
- **DigitalOcean Provider**: https://registry.terraform.io/providers/digitalocean/digitalocean/latest/docs
- **DigitalOcean Docs**: https://docs.digitalocean.com/

## Next Steps

1. ✅ Initialize Terraform
2. ✅ Plan infrastructure
3. ✅ Apply infrastructure
4. ⏳ Add secrets via dashboard
5. ⏳ Deploy application
6. ⏳ Configure monitoring
7. ⏳ Test failover procedures
