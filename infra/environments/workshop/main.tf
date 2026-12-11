locals {
  name = "kyc-${var.environment}"

  # Parâmetros não secretos lidos pelo backend em /kyc/<ambiente>/ (CONFIG_SOURCE=aws).
  ssm_parameters = merge(
    {
      LOG_LEVEL                 = "info"
      ADAPTER_KYC               = var.kyc_adapter
      ADAPTER_IDENTITY          = "real"
      ADAPTER_PUSH              = var.push_adapter
      FLAG_KYC_MOCK             = tostring(var.flag_kyc_mock)
      FLAG_PHONE_CODE_SIMULATED = tostring(var.flag_phone_code_simulated)
      PWNED_CHECK_ENABLED       = "true"
      COGNITO_USER_POOL_ID      = module.identity.user_pool_id
      COGNITO_CLIENT_ID         = module.identity.client_id
      KYC_POLL_INTERVAL_SECONDS = tostring(var.kyc_poll_interval_seconds)
      KYC_POLL_MIN_AGE_SECONDS  = tostring(var.kyc_poll_min_age_seconds)
      KYC_RETRY_WAIT_SECONDS    = tostring(var.kyc_retry_wait_seconds)
      LOGIN_FAILURE_MIN_MS      = "600"
    },
    { for key, value in var.rate_limits : "RATE_LIMIT_${key}" => tostring(value) },
    var.didit_workflow_id != "" ? { DIDIT_WORKFLOW_ID = var.didit_workflow_id } : {},
  )
}

module "network" {
  source = "../../modules/network"

  name                       = local.name
  enable_interface_endpoints = var.enable_interface_endpoints
  nat_mode                   = var.nat_mode
  flow_log_retention_days    = var.log_retention_days
}

module "data" {
  source = "../../modules/data"

  name                        = local.name
  environment                 = var.environment
  data_subnet_ids             = module.network.data_subnet_ids
  db_security_group_id        = module.network.db_security_group_id
  instance_class              = var.db_instance_class
  postgres_major_version      = var.db_postgres_major_version
  multi_az                    = var.db_multi_az
  deletion_protection         = var.deletion_protection
  secret_recovery_window_days = var.secret_recovery_window_days
  backup_retention_days       = var.db_backup_retention_days
  performance_insights        = var.db_performance_insights
  enhanced_monitoring         = var.db_enhanced_monitoring
  skip_final_snapshot         = var.db_skip_final_snapshot
}

module "identity" {
  source = "../../modules/identity"

  name                = local.name
  deletion_protection = var.deletion_protection
}

module "edge" {
  source = "../../modules/edge"

  name                  = local.name
  vpc_id                = module.network.vpc_id
  public_subnet_ids     = module.network.public_subnet_ids
  alb_security_group_id = module.network.alb_security_group_id
  deletion_protection   = var.deletion_protection
  enable_waf            = var.enable_waf
  log_retention_days    = var.log_retention_days
}

module "compute" {
  source = "../../modules/compute"

  name                  = local.name
  environment           = var.environment
  region                = var.aws_region
  task_subnet_ids       = module.network.task_subnet_ids
  assign_public_ip      = module.network.task_assign_public_ip
  container_insights    = var.container_insights
  log_retention_days    = var.log_retention_days
  app_security_group_id = module.network.app_security_group_id
  kms_key_arn           = module.data.kms_key_arn

  image_tag       = var.image_tag
  deploy_services = var.deploy_services
  api_min_tasks   = var.api_min_tasks
  api_max_tasks   = var.api_max_tasks
  worker_tasks    = var.worker_tasks
  api_cpu         = var.api_cpu
  api_memory      = var.api_memory
  worker_cpu      = var.worker_cpu
  worker_memory   = var.worker_memory

  target_group_blue_arn        = module.edge.target_group_blue_arn
  target_group_green_arn       = module.edge.target_group_green_arn
  production_listener_rule_arn = module.edge.production_listener_rule_arn
  alb_arn_suffix               = module.edge.alb_arn_suffix
  blue_green                   = var.blue_green

  db_host              = module.data.db_address
  db_port              = module.data.db_port
  db_name              = module.data.db_name
  db_admin_user        = module.data.db_admin_user
  db_master_secret_arn = module.data.db_master_secret_arn
  secret_arns          = module.data.secret_arns

  cognito_user_pool_arn = module.identity.user_pool_arn
  inject_didit_secrets  = var.kyc_adapter == "real"
  inject_expo_token     = var.inject_expo_token
  ssm_parameters        = local.ssm_parameters
}

module "observability" {
  source = "../../modules/observability"

  name                      = local.name
  region                    = var.aws_region
  alert_emails              = var.alert_emails
  log_groups                = module.compute.log_group_names
  cluster_name              = module.compute.cluster_name
  api_service_name          = module.compute.api_service_name
  worker_service_name       = module.compute.worker_service_name
  api_min_tasks             = var.api_min_tasks
  worker_tasks              = var.worker_tasks
  alb_arn_suffix            = module.edge.alb_arn_suffix
  db_instance_id            = module.data.db_instance_id
  web_acl_name              = module.edge.web_acl_name
  container_insights        = var.container_insights
  kyc_poll_interval_seconds = var.kyc_poll_interval_seconds
}

module "cicd" {
  source = "../../modules/cicd"

  name                 = local.name
  github_repository    = var.github_repository
  create_oidc_provider = var.create_github_oidc_provider
  ecr_repository_arn   = module.compute.ecr_repository_arn
  kms_key_arn          = module.data.kms_key_arn
}

# Alertas de custo (decisão Q9): 50%, 80% e 100% do orçamento mensal.
resource "aws_budgets_budget" "monthly" {
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "notification" {
    for_each = [50, 80, 100]
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value
      threshold_type             = "PERCENTAGE"
      notification_type          = "ACTUAL"
      subscriber_email_addresses = var.alert_emails
    }
  }
}
