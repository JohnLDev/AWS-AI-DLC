terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  app_port       = 3000
  image          = "${aws_ecr_repository.backend.repository_url}:${var.image_tag}"
  ssm_path       = "/kyc/${var.environment}/"
  ca_path        = "/app/services/backend/certs/rds-global-bundle.pem"
  api_service    = "${var.name}-api"
  worker_service = "${var.name}-worker"

  # Variáveis comuns a API e worker. O restante da configuração vem do SSM (CONFIG_SOURCE=aws).
  common_env = {
    APP_ENV              = var.environment
    PORT                 = tostring(local.app_port)
    CONFIG_SOURCE        = "aws"
    AWS_CONFIG_PATH      = local.ssm_path
    DATABASE_SSL         = "true"
    DATABASE_SSL_CA_PATH = local.ca_path
    APP_VERSION          = var.image_tag
    AWS_REGION           = var.region
  }

  # Cada segredo é lido pela execution role e injetado como variável de ambiente (chave JSON do segredo).
  secret_source = {
    DATABASE_URL         = "db_app"
    PHONE_CODE_PEPPER    = "peppers"
    RATE_LIMIT_PEPPER    = "peppers"
    DIDIT_API_KEY        = "didit"
    DIDIT_WEBHOOK_SECRET = "didit"
    EXPO_ACCESS_TOKEN    = "expo"
  }
  secret_ref = { for key, source in local.secret_source : key => "${var.secret_arns[source]}:${key}::" }

  api_secret_names = concat(
    ["DATABASE_URL", "PHONE_CODE_PEPPER", "RATE_LIMIT_PEPPER"],
    var.inject_didit_secrets ? ["DIDIT_API_KEY", "DIDIT_WEBHOOK_SECRET"] : [],
  )
  worker_secret_names = concat(
    ["DATABASE_URL"],
    var.inject_didit_secrets ? ["DIDIT_API_KEY"] : [],
    var.inject_expo_token ? ["EXPO_ACCESS_TOKEN"] : [],
  )

  api_secrets    = [for k in local.api_secret_names : { name = k, valueFrom = local.secret_ref[k] }]
  worker_secrets = [for k in local.worker_secret_names : { name = k, valueFrom = local.secret_ref[k] }]

  # ARNs dos segredos que cada execution role pode ler.
  api_secret_arns    = distinct([for k in local.api_secret_names : var.secret_arns[local.secret_source[k]]])
  worker_secret_arns = distinct([for k in local.worker_secret_names : var.secret_arns[local.secret_source[k]]])
}

# --- ECR ---------------------------------------------------------------------

resource "aws_ecr_repository" "backend" {
  name                 = "kyc-backend"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = false

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = var.kms_key_arn
  }
}

resource "aws_ecr_lifecycle_policy" "backend" {
  repository = aws_ecr_repository.backend.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Remove imagens sem tag"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = var.ecr_untagged_expire_days
        }
        action = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "Mantem as ultimas imagens"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = var.ecr_keep_images
        }
        action = { type = "expire" }
      },
    ]
  })
}

# --- Logs --------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "api" {
  name              = "/kyc/${var.environment}/api"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "worker" {
  name              = "/kyc/${var.environment}/worker"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "ops" {
  name              = "/kyc/${var.environment}/ops"
  retention_in_days = var.log_retention_days
}

# --- Parâmetros SSM (não secretos) --------------------------------------------

resource "aws_ssm_parameter" "config" {
  for_each = var.ssm_parameters
  name     = "${local.ssm_path}${each.key}"
  type     = "String"
  value    = each.value
}

# --- IAM ---------------------------------------------------------------------

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

# Execution roles (puxam a imagem, gravam logs e injetam segredos). Uma por perfil de acesso.
data "aws_iam_policy_document" "exec_common" {
  statement {
    sid       = "EcrToken"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid       = "EcrPull"
    actions   = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"]
    resources = [aws_ecr_repository.backend.arn]
  }
  statement {
    sid       = "DecryptWithKey"
    actions   = ["kms:Decrypt"]
    resources = [var.kms_key_arn]
  }
}

data "aws_iam_policy_document" "exec_api" {
  source_policy_documents = [data.aws_iam_policy_document.exec_common.json]
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }
  statement {
    sid       = "Secrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = local.api_secret_arns
  }
}

data "aws_iam_policy_document" "exec_worker" {
  source_policy_documents = [data.aws_iam_policy_document.exec_common.json]
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.worker.arn}:*"]
  }
  statement {
    sid       = "Secrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = local.worker_secret_arns
  }
}

data "aws_iam_policy_document" "exec_ops" {
  source_policy_documents = [data.aws_iam_policy_document.exec_common.json]
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.ops.arn}:*"]
  }
  statement {
    sid       = "Secrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [var.secret_arns["db_app"], var.secret_arns["db_migrator"], var.db_master_secret_arn]
  }
}

resource "aws_iam_role" "exec_api" {
  name               = "${local.api_service}-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "exec_api" {
  name   = "exec"
  role   = aws_iam_role.exec_api.id
  policy = data.aws_iam_policy_document.exec_api.json
}

resource "aws_iam_role" "exec_worker" {
  name               = "${local.worker_service}-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "exec_worker" {
  name   = "exec"
  role   = aws_iam_role.exec_worker.id
  policy = data.aws_iam_policy_document.exec_worker.json
}

resource "aws_iam_role" "exec_ops" {
  name               = "${var.name}-ops-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "exec_ops" {
  name   = "exec"
  role   = aws_iam_role.exec_ops.id
  policy = data.aws_iam_policy_document.exec_ops.json
}

# Task roles (permissões da aplicação em execução).
data "aws_iam_policy_document" "task_ssm" {
  statement {
    sid     = "ReadConfig"
    actions = ["ssm:GetParametersByPath", "ssm:GetParameters", "ssm:GetParameter"]
    resources = [
      "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter/kyc/${var.environment}",
      "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter/kyc/${var.environment}/*",
    ]
  }
}

data "aws_iam_policy_document" "task_api" {
  source_policy_documents = [data.aws_iam_policy_document.task_ssm.json]
  statement {
    sid = "CognitoAdmin"
    actions = [
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminSetUserPassword",
      "cognito-idp:AdminInitiateAuth",
      "cognito-idp:AdminDeleteUser",
    ]
    resources = [var.cognito_user_pool_arn]
  }
}

data "aws_iam_policy_document" "task_worker" {
  source_policy_documents = [data.aws_iam_policy_document.task_ssm.json]
  statement {
    sid       = "CognitoCleanup"
    actions   = ["cognito-idp:AdminDeleteUser"]
    resources = [var.cognito_user_pool_arn]
  }
}

resource "aws_iam_role" "task_api" {
  name               = "${local.api_service}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "task_api" {
  name   = "app"
  role   = aws_iam_role.task_api.id
  policy = data.aws_iam_policy_document.task_api.json
}

resource "aws_iam_role" "task_worker" {
  name               = "${local.worker_service}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "task_worker" {
  name   = "app"
  role   = aws_iam_role.task_worker.id
  policy = data.aws_iam_policy_document.task_worker.json
}

# Tarefas pontuais (migração e papéis do banco) não chamam nenhuma API da AWS.
resource "aws_iam_role" "task_ops" {
  name               = "${var.name}-ops-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

# Role usada pelo ECS para trocar o tráfego no blue/green (listener rules e target groups).
data "aws_iam_policy_document" "ecs_infra_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "ecs_infrastructure" {
  name               = "${var.name}-ecs-infrastructure"
  assume_role_policy = data.aws_iam_policy_document.ecs_infra_assume.json
}

resource "aws_iam_role_policy_attachment" "ecs_infrastructure" {
  role       = aws_iam_role.ecs_infrastructure.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonECSInfrastructureRolePolicyForLoadBalancers"
}

# --- Cluster e task definitions ----------------------------------------------

resource "aws_ecs_cluster" "this" {
  name = var.name
  setting {
    name  = "containerInsights"
    value = var.container_insights ? "enabled" : "disabled"
  }
}

resource "aws_ecs_cluster_capacity_providers" "this" {
  cluster_name       = aws_ecs_cluster.this.name
  capacity_providers = ["FARGATE"]
}

locals {
  log_config = {
    api = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.api.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "api"
      }
    }
    worker = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.worker.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "worker"
      }
    }
    ops = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.ops.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "ops"
      }
    }
  }

  tmp_mount = [{ sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }]
}

resource "aws_ecs_task_definition" "api" {
  family                   = local.api_service
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.api_cpu
  memory                   = var.api_memory
  execution_role_arn       = aws_iam_role.exec_api.arn
  task_role_arn            = aws_iam_role.task_api.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([
    {
      name                   = "api"
      image                  = local.image
      essential              = true
      readonlyRootFilesystem = true
      portMappings           = [{ containerPort = local.app_port, protocol = "tcp" }]
      mountPoints            = local.tmp_mount
      environment            = [for k, v in merge(local.common_env, { SERVICE_NAME = "api", CLIENT_IP_SOURCE = "cloudfront" }) : { name = k, value = v }]
      secrets                = local.api_secrets
      logConfiguration       = local.log_config.api
      stopTimeout            = 30
      healthCheck = {
        command     = ["CMD", "/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:${local.app_port}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
        interval    = 15
        timeout     = 5
        retries     = 3
        startPeriod = 30
      }
    }
  ])
}

resource "aws_ecs_task_definition" "worker" {
  family                   = local.worker_service
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.worker_cpu
  memory                   = var.worker_memory
  execution_role_arn       = aws_iam_role.exec_worker.arn
  task_role_arn            = aws_iam_role.task_worker.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([
    {
      name                   = "worker"
      image                  = local.image
      essential              = true
      readonlyRootFilesystem = true
      command                = ["services/backend/dist/src/entrypoints/worker.js"]
      mountPoints            = local.tmp_mount
      environment            = [for k, v in merge(local.common_env, { SERVICE_NAME = "worker" }) : { name = k, value = v }]
      secrets                = local.worker_secrets
      logConfiguration       = local.log_config.worker
      stopTimeout            = 30
    }
  ])
}

# Tarefa pontual: cria os papéis kyc_migrator e kyc_app. Rode antes e depois da migração.
resource "aws_ecs_task_definition" "db_bootstrap" {
  family                   = "${var.name}-db-bootstrap"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.exec_ops.arn
  task_role_arn            = aws_iam_role.task_ops.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([
    {
      name                   = "db-bootstrap"
      image                  = local.image
      essential              = true
      readonlyRootFilesystem = true
      command                = ["services/backend/dist/scripts/db-bootstrap.js"]
      environment = [
        { name = "DB_HOST", value = var.db_host },
        { name = "DB_PORT", value = tostring(var.db_port) },
        { name = "DB_NAME", value = var.db_name },
        { name = "DB_ADMIN_USER", value = var.db_admin_user },
        { name = "DATABASE_SSL_CA_PATH", value = local.ca_path },
      ]
      secrets = [
        { name = "DB_ADMIN_PASSWORD", valueFrom = "${var.db_master_secret_arn}:password::" },
        { name = "DB_APP_PASSWORD", valueFrom = "${var.secret_arns["db_app"]}:password::" },
        { name = "DB_MIGRATOR_PASSWORD", valueFrom = "${var.secret_arns["db_migrator"]}:password::" },
      ]
      logConfiguration = local.log_config.ops
    }
  ])
}

# Tarefa pontual: roda as migrações como kyc_migrator. Faz parte do deploy (antes de trocar a versão).
resource "aws_ecs_task_definition" "migrate" {
  family                   = "${var.name}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.exec_ops.arn
  task_role_arn            = aws_iam_role.task_ops.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([
    {
      name                   = "migrate"
      image                  = local.image
      essential              = true
      readonlyRootFilesystem = true
      command                = ["services/backend/dist/scripts/migrate.js"]
      environment = [
        { name = "APP_ENV", value = var.environment },
        { name = "DATABASE_SSL", value = "true" },
        { name = "DATABASE_SSL_CA_PATH", value = local.ca_path },
      ]
      secrets          = [{ name = "DATABASE_URL", valueFrom = "${var.secret_arns["db_migrator"]}:DATABASE_URL::" }]
      logConfiguration = local.log_config.ops
    }
  ])
}

# --- Serviços ----------------------------------------------------------------

resource "aws_ecs_service" "api" {
  name            = local.api_service
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.api.arn
  desired_count   = 0
  launch_type     = "FARGATE"

  health_check_grace_period_seconds  = 60
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  enable_execute_command             = false
  propagate_tags                     = "SERVICE"

  network_configuration {
    subnets          = var.task_subnet_ids
    security_groups  = [var.app_security_group_id]
    assign_public_ip = var.assign_public_ip
  }

  load_balancer {
    target_group_arn = var.target_group_blue_arn
    container_name   = "api"
    container_port   = local.app_port

    dynamic "advanced_configuration" {
      for_each = var.blue_green ? [1] : []
      content {
        alternate_target_group_arn = var.target_group_green_arn
        production_listener_rule   = var.production_listener_rule_arn
        role_arn                   = aws_iam_role.ecs_infrastructure.arn
      }
    }
  }

  dynamic "deployment_configuration" {
    for_each = var.blue_green ? [1] : []
    content {
      strategy             = "BLUE_GREEN"
      bake_time_in_minutes = var.blue_green_bake_minutes
    }
  }

  dynamic "deployment_circuit_breaker" {
    for_each = var.blue_green ? [] : [1]
    content {
      enable   = true
      rollback = true
    }
  }

  alarms {
    enable      = true
    rollback    = true
    alarm_names = [aws_cloudwatch_metric_alarm.api_5xx_rollback.alarm_name]
  }

  lifecycle {
    # A contagem é controlada pelo Application Auto Scaling (min e max abaixo).
    ignore_changes = [desired_count]
  }

  depends_on = [aws_ecs_cluster_capacity_providers.this]
}

resource "aws_ecs_service" "worker" {
  name            = local.worker_service
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.worker.arn
  desired_count   = 0
  launch_type     = "FARGATE"

  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  enable_execute_command             = false
  propagate_tags                     = "SERVICE"

  network_configuration {
    subnets          = var.task_subnet_ids
    security_groups  = [var.app_security_group_id]
    assign_public_ip = var.assign_public_ip
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  lifecycle {
    ignore_changes = [desired_count]
  }

  depends_on = [aws_ecs_cluster_capacity_providers.this]
}

# Alarme que dispara o rollback automático do deploy da API (5xx do ALB).
resource "aws_cloudwatch_metric_alarm" "api_5xx_rollback" {
  alarm_name          = "${local.api_service}-deploy-5xx"
  alarm_description   = "5xx vindos das tasks da API durante o deploy. Dispara o rollback."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  dimensions          = { LoadBalancer = var.alb_arn_suffix }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 2
  datapoints_to_alarm = 2
  threshold           = 10
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
}

# --- Auto scaling ------------------------------------------------------------

resource "aws_appautoscaling_target" "api" {
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.api.name}"
  min_capacity       = var.deploy_services ? var.api_min_tasks : 0
  max_capacity       = var.deploy_services ? var.api_max_tasks : 0
}

resource "aws_appautoscaling_policy" "api_cpu" {
  name               = "${local.api_service}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.api.service_namespace
  scalable_dimension = aws_appautoscaling_target.api.scalable_dimension
  resource_id        = aws_appautoscaling_target.api.resource_id

  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

# O worker roda sempre com a contagem fixa (min = max).
resource "aws_appautoscaling_target" "worker" {
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.worker.name}"
  min_capacity       = var.deploy_services ? var.worker_tasks : 0
  max_capacity       = var.deploy_services ? var.worker_tasks : 0
}

output "cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "api_service_name" {
  value = aws_ecs_service.api.name
}

output "worker_service_name" {
  value = aws_ecs_service.worker.name
}

output "ecr_repository_url" {
  value = aws_ecr_repository.backend.repository_url
}

output "ecr_repository_arn" {
  value = aws_ecr_repository.backend.arn
}

output "log_group_names" {
  value = {
    api    = aws_cloudwatch_log_group.api.name
    worker = aws_cloudwatch_log_group.worker.name
    ops    = aws_cloudwatch_log_group.ops.name
  }
}

output "ops_task" {
  description = "Dados para rodar as tarefas pontuais (aws ecs run-task)."
  value = {
    db_bootstrap_family = aws_ecs_task_definition.db_bootstrap.family
    migrate_family      = aws_ecs_task_definition.migrate.family
  }
}
