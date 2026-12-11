terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" {
  type = string
}

variable "region" {
  type = string
}

variable "alert_emails" {
  description = "E-mails que recebem os alarmes. Cada um precisa confirmar a inscrição pelo link enviado pela AWS."
  type        = list(string)
}

variable "log_groups" {
  description = "Nomes dos log groups: api, worker."
  type        = map(string)
}

variable "cluster_name" {
  type = string
}

variable "api_service_name" {
  type = string
}

variable "worker_service_name" {
  type = string
}

variable "api_min_tasks" {
  type = number
}

variable "worker_tasks" {
  type = number
}

variable "alb_arn_suffix" {
  type = string
}

variable "db_instance_id" {
  type = string
}

variable "db_max_connections_alarm" {
  description = "Conexões abertas que disparam o alarme (o pior caso do design é 58)."
  type        = number
  default     = 80
}

variable "web_acl_name" {
  description = "Vazio quando o WAF está desligado (sem alarme nem gráfico do WAF)."
  type        = string
  default     = ""
}

variable "container_insights" {
  description = "false remove os alarmes e o gráfico que dependem do Container Insights."
  type        = bool
  default     = true
}

variable "kyc_poll_interval_seconds" {
  description = "Intervalo da rotina de reconciliação do KYC (usado para decidir se ela parou)."
  type        = number
  default     = 300
}

data "aws_caller_identity" "current" {}

locals {
  filter_namespace = "KycOnboarding/Alarms"

  # Alarmes baseados em linhas de log. A métrica EMF original tem dimensões; o filtro de métrica soma tudo
  # em uma métrica sem dimensão, que é o que o alarme precisa.
  log_filters = {
    WebhookRejected        = { pattern = "{ $.WebhookRejected = * }", threshold = 10, groups = ["api"], description = "Webhook da Didit rejeitado (assinatura ou formato)" }
    InvalidTransition      = { pattern = "{ $.InvalidTransition = * }", threshold = 1, groups = ["api", "worker"], description = "Transicao de status de KYC invalida" }
    KycResultOverdue       = { pattern = "{ $.KycResultOverdue = * }", threshold = 1, groups = ["worker"], description = "Resultado de KYC atrasado" }
    KycProviderUnavailable = { pattern = "{ $.KycProviderUnavailable = * }", threshold = 5, groups = ["api", "worker"], description = "Didit indisponivel" }
    KycProviderAuthFailed  = { pattern = "{ $.KycProviderAuthFailed = * }", threshold = 1, groups = ["api", "worker"], description = "Didit recusou a credencial (API key)" }
    PushFailed             = { pattern = "{ $.PushFailed = * }", threshold = 5, groups = ["worker"], description = "Falha ao enviar notificacao push" }
    LoginFailed            = { pattern = "{ $.LoginFailed = * }", threshold = 100, groups = ["api"], description = "Pico de logins invalidos" }
    LoginLocked            = { pattern = "{ $.LoginLocked = * }", threshold = 10, groups = ["api"], description = "Contas bloqueadas por tentativas de login" }
    RefreshReuseDetected   = { pattern = "{ $.RefreshReuseDetected = * }", threshold = 1, groups = ["api"], description = "Reuso de refresh token detectado" }
    LogoutRevokeFailed     = { pattern = "{ $.LogoutRevokeFailed = * }", threshold = 5, groups = ["api"], description = "Falha ao revogar o refresh token no logout" }
    OutboxEventFailed      = { pattern = "{ $.OutboxEventFailed = * }", threshold = 1, groups = ["worker"], description = "Evento do outbox falhou" }
    IdentityOrphaned       = { pattern = "{ $.IdentityOrphaned = * }", threshold = 1, groups = ["api", "worker"], description = "Usuario do Cognito sem conta no banco" }
    PwnedCheckSkipped      = { pattern = "{ $.PwnedCheckSkipped = * }", threshold = 20, groups = ["api"], description = "Checagem de senha vazada indisponivel" }
    RateLimited            = { pattern = "{ $.RateLimited = * }", threshold = 300, groups = ["api"], description = "Muitas requisicoes limitadas pela aplicacao" }
    ConfigStartupRefused   = { pattern = "\"CONFIG_STARTUP_REFUSED\"", threshold = 1, groups = ["api", "worker"], description = "Inicializacao recusada por configuracao invalida" }
    Api5xx                 = { pattern = "{ $.message = \"request completed\" && $.status >= 500 }", threshold = 10, groups = ["api"], description = "Respostas 5xx da API" }
    Webhook5xx             = { pattern = "{ $.message = \"request completed\" && $.route = \"/v1/webhooks/didit\" && $.status >= 500 }", threshold = 1, groups = ["api"], description = "5xx no webhook da Didit" }
    Login5xx               = { pattern = "{ $.message = \"request completed\" && $.route = \"/v1/auth/*\" && $.status >= 500 }", threshold = 3, groups = ["api"], description = "5xx nas rotas de login e renovacao" }
  }

  filter_instances = merge([
    for key, filter in local.log_filters : {
      for group in filter.groups : "${key}-${group}" => {
        metric  = key
        group   = group
        pattern = filter.pattern
      }
    }
  ]...)

  # Rotinas do worker: alarme quando nenhuma execução OK aparece na janela.
  jobs = {
    IdentityReconcileJob = { period = 300, evaluation_periods = 3 }
    KycReconciliationJob = { period = max(300, var.kyc_poll_interval_seconds), evaluation_periods = 3 }
    DraftCleanupJob      = { period = 3600, evaluation_periods = 3 }
    RateLimitCleanupJob  = { period = 3600, evaluation_periods = 3 }
    AuthCleanupJob       = { period = 3600, evaluation_periods = 3 }
    KycEventCleanupJob   = { period = 3600, evaluation_periods = 3 }
  }

  sns_alarm_actions = [aws_sns_topic.alerts.arn]
}

# --- SNS ---------------------------------------------------------------------

resource "aws_kms_key" "sns" {
  description         = "${var.name}: topico de alertas"
  enable_key_rotation = true
}

data "aws_iam_policy_document" "sns_key" {
  statement {
    sid       = "AccountAdmin"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }
  statement {
    sid       = "AlarmsAndEventsPublish"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com", "events.rds.amazonaws.com"]
    }
  }
}

resource "aws_kms_key_policy" "sns" {
  key_id = aws_kms_key.sns.id
  policy = data.aws_iam_policy_document.sns_key.json
}

resource "aws_sns_topic" "alerts" {
  name              = "${var.name}-alerts"
  kms_master_key_id = aws_kms_key.sns.arn
}

resource "aws_sns_topic_subscription" "email" {
  for_each  = toset(var.alert_emails)
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_db_event_subscription" "rds" {
  name      = "${var.name}-rds"
  sns_topic = aws_sns_topic.alerts.arn

  source_type      = "db-instance"
  source_ids       = [var.db_instance_id]
  event_categories = ["availability", "failure", "failover", "low storage", "maintenance", "notification", "recovery", "configuration change"]
}

# --- Alarmes baseados em log -------------------------------------------------

resource "aws_cloudwatch_log_metric_filter" "this" {
  for_each       = local.filter_instances
  name           = "${var.name}-${each.key}"
  log_group_name = var.log_groups[each.value.group]
  pattern        = each.value.pattern

  metric_transformation {
    name      = each.value.metric
    namespace = local.filter_namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "log" {
  for_each            = local.log_filters
  alarm_name          = "${var.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = local.filter_namespace
  metric_name         = each.key
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions

  depends_on = [aws_cloudwatch_log_metric_filter.this]
}

resource "aws_cloudwatch_log_metric_filter" "job_ok" {
  for_each       = local.jobs
  name           = "${var.name}-JobOk-${each.key}"
  log_group_name = var.log_groups["worker"]
  pattern        = "{ $.JobRun = * && $.Outcome = \"OK\" && $.Job = \"${each.key}\" }"

  metric_transformation {
    name      = "JobOk-${each.key}"
    namespace = local.filter_namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "job_stopped" {
  for_each            = local.jobs
  alarm_name          = "${var.name}-JobStopped-${each.key}"
  alarm_description   = "A rotina ${each.key} nao concluiu nenhuma execucao na janela."
  namespace           = local.filter_namespace
  metric_name         = "JobOk-${each.key}"
  statistic           = "Sum"
  period              = each.value.period
  evaluation_periods  = each.value.evaluation_periods
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions

  depends_on = [aws_cloudwatch_log_metric_filter.job_ok]
}

# --- Alarmes de plataforma (ALB, ECS, RDS, WAF, métricas EMF) --------------------

resource "aws_cloudwatch_metric_alarm" "alb_latency" {
  alarm_name          = "${var.name}-api-latency-p95"
  alarm_description   = "Latencia p95 da API acima de 1,5 s."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  dimensions          = { LoadBalancer = var.alb_arn_suffix }
  extended_statistic  = "p95"
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = 1.5
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "alb_5xx" {
  alarm_name          = "${var.name}-alb-target-5xx"
  alarm_description   = "5xx vindos das tasks, medidos no ALB."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  dimensions          = { LoadBalancer = var.alb_arn_suffix }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 10
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "tasks_below_min" {
  for_each = var.container_insights ? {
    api    = { service = var.api_service_name, minimum = var.api_min_tasks }
    worker = { service = var.worker_service_name, minimum = var.worker_tasks }
  } : {}
  alarm_name          = "${var.name}-${each.key}-tasks-below-minimum"
  alarm_description   = "Menos tasks em execucao do que o minimo (${each.key})."
  namespace           = "ECS/ContainerInsights"
  metric_name         = "RunningTaskCount"
  dimensions          = { ClusterName = var.cluster_name, ServiceName = each.value.service }
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = each.value.minimum
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "deep_health" {
  alarm_name          = "${var.name}-deep-health-postgres"
  alarm_description   = "A verificacao profunda do PostgreSQL falhou ou deixou de ser publicada."
  namespace           = "KycOnboarding"
  metric_name         = "DeepHealthPostgres"
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "outbox_pending" {
  alarm_name          = "${var.name}-outbox-pending"
  alarm_description   = "Outbox com mais de 100 eventos pendentes por 15 minutos."
  namespace           = "KycOnboarding"
  metric_name         = "OutboxPending"
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = 100
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "rds" {
  for_each = {
    cpu = {
      metric      = "CPUUtilization", statistic = "Average", threshold = 80, comparison = "GreaterThanThreshold"
      description = "CPU do RDS acima de 80%"
    }
    connections = {
      metric      = "DatabaseConnections", statistic = "Maximum", threshold = var.db_max_connections_alarm, comparison = "GreaterThanThreshold"
      description = "Conexoes abertas no RDS acima do esperado"
    }
    free_storage = {
      metric      = "FreeStorageSpace", statistic = "Minimum", threshold = 5 * 1024 * 1024 * 1024, comparison = "LessThanThreshold"
      description = "Menos de 5 GB livres no RDS"
    }
    free_memory = {
      metric      = "FreeableMemory", statistic = "Minimum", threshold = 256 * 1024 * 1024, comparison = "LessThanThreshold"
      description = "Menos de 256 MB de memoria livre no RDS"
    }
  }
  alarm_name          = "${var.name}-rds-${each.key}"
  alarm_description   = each.value.description
  namespace           = "AWS/RDS"
  metric_name         = each.value.metric
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
  statistic           = each.value.statistic
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = each.value.threshold
  comparison_operator = each.value.comparison
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions
}

# Métricas do WAF no escopo CloudFront ficam em us-east-1, com a dimensão Region = Global.
resource "aws_cloudwatch_metric_alarm" "waf_blocked" {
  count               = var.web_acl_name != "" ? 1 : 0
  alarm_name          = "${var.name}-waf-blocked-spike"
  alarm_description   = "Pico de requisicoes bloqueadas pelo WAF."
  namespace           = "AWS/WAFV2"
  metric_name         = "BlockedRequests"
  dimensions          = { WebACL = var.web_acl_name, Rule = "ALL", Region = "Global" }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 500
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.sns_alarm_actions
  ok_actions          = local.sns_alarm_actions
}

# --- Dashboard ---------------------------------------------------------------

locals {
  alarm_metric = { for key in keys(local.log_filters) : key => [local.filter_namespace, key] }

  dashboard_widgets = [
    {
      type       = "text", x = 0, y = 0, width = 24, height = 1
      properties = { markdown = "## API e borda" }
    },
    {
      type = "metric", x = 0, y = 1, width = 8, height = 6
      properties = {
        title = "Requisicoes e 5xx (ALB)", region = var.region, stat = "Sum", period = 300
        metrics = [
          ["AWS/ApplicationELB", "RequestCount", "LoadBalancer", var.alb_arn_suffix],
          ["AWS/ApplicationELB", "HTTPCode_Target_5XX_Count", "LoadBalancer", var.alb_arn_suffix],
        ]
      }
    },
    {
      type = "metric", x = 8, y = 1, width = 8, height = 6
      properties = {
        title   = "Latencia p95 (ALB)", region = var.region, stat = "p95", period = 300
        metrics = [["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", var.alb_arn_suffix]]
      }
    },
    {
      type = "metric", x = 16, y = 1, width = 8, height = 6
      properties = {
        title   = var.web_acl_name != "" ? "WAF: bloqueios" : "ALB: conexoes ativas", region = var.region, stat = "Sum", period = 300
        metrics = var.web_acl_name != "" ? tolist([["AWS/WAFV2", "BlockedRequests", "WebACL", var.web_acl_name, "Rule", "ALL", "Region", "Global"]]) : tolist([["AWS/ApplicationELB", "ActiveConnectionCount", "LoadBalancer", var.alb_arn_suffix]])
      }
    },
    {
      type       = "text", x = 0, y = 7, width = 24, height = 1
      properties = { markdown = "## Tasks e banco" }
    },
    {
      type = "metric", x = 0, y = 8, width = 8, height = 6
      properties = {
        title = var.container_insights ? "Tasks em execucao" : "Memoria das tasks", region = var.region, stat = var.container_insights ? "Minimum" : "Average", period = 60
        metrics = var.container_insights ? tolist([
          ["ECS/ContainerInsights", "RunningTaskCount", "ClusterName", var.cluster_name, "ServiceName", var.api_service_name],
          ["ECS/ContainerInsights", "RunningTaskCount", "ClusterName", var.cluster_name, "ServiceName", var.worker_service_name],
          ]) : tolist([
          ["AWS/ECS", "MemoryUtilization", "ClusterName", var.cluster_name, "ServiceName", var.api_service_name],
          ["AWS/ECS", "MemoryUtilization", "ClusterName", var.cluster_name, "ServiceName", var.worker_service_name],
        ])
      }
    },
    {
      type = "metric", x = 8, y = 8, width = 8, height = 6
      properties = {
        title = "CPU das tasks", region = var.region, stat = "Average", period = 60
        metrics = [
          ["AWS/ECS", "CPUUtilization", "ClusterName", var.cluster_name, "ServiceName", var.api_service_name],
          ["AWS/ECS", "CPUUtilization", "ClusterName", var.cluster_name, "ServiceName", var.worker_service_name],
        ]
      }
    },
    {
      type = "metric", x = 16, y = 8, width = 8, height = 6
      properties = {
        title = "RDS: CPU e conexoes", region = var.region, stat = "Average", period = 300
        metrics = [
          ["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", var.db_instance_id],
          ["AWS/RDS", "DatabaseConnections", "DBInstanceIdentifier", var.db_instance_id, { yAxis = "right" }],
        ]
      }
    },
    {
      type       = "text", x = 0, y = 14, width = 24, height = 1
      properties = { markdown = "## KYC" }
    },
    {
      type = "metric", x = 0, y = 15, width = 12, height = 6
      properties = {
        title = "KYC: alertas", region = var.region, stat = "Sum", period = 300
        metrics = [
          local.alarm_metric["WebhookRejected"], local.alarm_metric["KycResultOverdue"],
          local.alarm_metric["KycProviderUnavailable"], local.alarm_metric["KycProviderAuthFailed"],
          local.alarm_metric["PushFailed"], local.alarm_metric["InvalidTransition"],
        ]
      }
    },
    {
      type = "metric", x = 12, y = 15, width = 12, height = 6
      properties = {
        title   = "Outbox", region = var.region, stat = "Maximum", period = 300
        metrics = [["KycOnboarding", "OutboxPending"]]
      }
    },
    {
      type       = "text", x = 0, y = 21, width = 24, height = 1
      properties = { markdown = "## Acesso" }
    },
    {
      type = "metric", x = 0, y = 22, width = 12, height = 6
      properties = {
        title = "Login e sessao", region = var.region, stat = "Sum", period = 300
        metrics = [
          local.alarm_metric["LoginFailed"], local.alarm_metric["LoginLocked"],
          local.alarm_metric["RefreshReuseDetected"], local.alarm_metric["LogoutRevokeFailed"],
          local.alarm_metric["Login5xx"],
        ]
      }
    },
    {
      type = "metric", x = 12, y = 22, width = 12, height = 6
      properties = {
        title   = "Limites de taxa e checagem de senha", region = var.region, stat = "Sum", period = 300
        metrics = [local.alarm_metric["RateLimited"], local.alarm_metric["PwnedCheckSkipped"]]
      }
    },
  ]
}

resource "aws_cloudwatch_dashboard" "this" {
  dashboard_name = var.name
  dashboard_body = jsonencode({ widgets = local.dashboard_widgets })
}

output "alerts_topic_arn" {
  value = aws_sns_topic.alerts.arn
}

output "dashboard_name" {
  value = aws_cloudwatch_dashboard.this.dashboard_name
}
