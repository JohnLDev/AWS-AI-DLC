variable "name" {
  description = "Prefixo dos recursos (por exemplo, kyc-workshop)."
  type        = string
}

variable "environment" {
  description = "Nome do ambiente (APP_ENV). O backend só aceita os ambientes conhecidos (local e workshop)."
  type        = string
}

variable "region" {
  type = string
}

variable "task_subnet_ids" {
  description = "Sub-redes das tasks (privadas com NAT, ou públicas sem NAT)."
  type        = list(string)
}

variable "assign_public_ip" {
  description = "true quando as tasks rodam em sub-rede pública (sem NAT)."
  type        = bool
  default     = false
}

variable "container_insights" {
  description = "Métricas por task no CloudWatch (cobradas). Os alarmes de tasks abaixo do mínimo dependem delas."
  type        = bool
  default     = true
}

variable "app_security_group_id" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "image_tag" {
  description = "Tag da imagem do backend no ECR (use o SHA do commit)."
  type        = string
}

variable "deploy_services" {
  description = "false mantém API e worker com 0 tasks (use antes de enviar a primeira imagem ao ECR)."
  type        = bool
}

variable "api_cpu" {
  type    = number
  default = 512
}

variable "api_memory" {
  type    = number
  default = 1024
}

variable "worker_cpu" {
  type    = number
  default = 256
}

variable "worker_memory" {
  type    = number
  default = 512
}

variable "api_min_tasks" {
  type    = number
  default = 2
}

variable "api_max_tasks" {
  type    = number
  default = 4
}

variable "worker_tasks" {
  type    = number
  default = 2
}

variable "log_retention_days" {
  type    = number
  default = 90
}

variable "ecr_untagged_expire_days" {
  type    = number
  default = 7
}

variable "ecr_keep_images" {
  type    = number
  default = 30
}

# --- Rede de entrada (do módulo edge) ---

variable "target_group_blue_arn" {
  type = string
}

variable "target_group_green_arn" {
  type = string
}

variable "production_listener_rule_arn" {
  type = string
}

variable "alb_arn_suffix" {
  description = "Sufixo do ARN do ALB (dimensão LoadBalancer das métricas)."
  type        = string
}

variable "blue_green" {
  description = "true usa o blue/green nativo do ECS no serviço da API. false usa rolling update com circuit breaker."
  type        = bool
}

variable "blue_green_bake_minutes" {
  type    = number
  default = 10
}

# --- Banco, segredos e Cognito ---

variable "db_host" {
  type = string
}

variable "db_port" {
  type = number
}

variable "db_name" {
  type = string
}

variable "db_admin_user" {
  type = string
}

variable "db_master_secret_arn" {
  type = string
}

variable "secret_arns" {
  description = "ARNs dos segredos criados pelo módulo data (db_app, db_migrator, peppers, didit, expo)."
  type        = map(string)
}

variable "cognito_user_pool_arn" {
  type = string
}

variable "inject_didit_secrets" {
  description = "true injeta DIDIT_API_KEY e DIDIT_WEBHOOK_SECRET nas tasks (use com ADAPTER_KYC=real, depois de carregar os valores)."
  type        = bool
}

variable "inject_expo_token" {
  description = "true injeta EXPO_ACCESS_TOKEN no worker (depois de carregar o valor)."
  type        = bool
}

variable "ssm_parameters" {
  description = "Parâmetros não secretos: chave => valor. Viram /kyc/<ambiente>/<chave> no SSM Parameter Store."
  type        = map(string)
}
