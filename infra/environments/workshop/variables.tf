variable "aws_account_id" {
  description = "ID da conta AWS dedicada (12 dígitos)."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id deve ter 12 dígitos."
  }
}

variable "aws_region" {
  description = "Região. O WAF do CloudFront exige us-east-1."
  type        = string
  default     = "us-east-1"
  validation {
    condition     = var.aws_region == "us-east-1"
    error_message = "Use us-east-1: o WAF com escopo CloudFront só existe nessa região."
  }
}

variable "environment" {
  description = "Nome do ambiente. É o valor de APP_ENV, e o backend só conhece local e workshop."
  type        = string
  default     = "workshop"
  validation {
    condition     = contains(["workshop"], var.environment)
    error_message = "O backend só aceita APP_ENV=workshop na AWS (veja platform/config/environment.ts)."
  }
}

variable "alert_emails" {
  description = "E-mails dos alarmes e dos alertas de orçamento. Cada endereço recebe um e-mail de confirmação da AWS."
  type        = list(string)
  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "Informe ao menos um e-mail."
  }
}

variable "monthly_budget_usd" {
  description = "Orçamento mensal em USD. Alertas em 50%, 80% e 100%."
  type        = number
  default     = 400
}

# --- Implantação ---

variable "image_tag" {
  description = "Tag da imagem do backend no ECR (use o SHA do commit)."
  type        = string
  default     = "bootstrap"
}

variable "deploy_services" {
  description = "false mantém API e worker com 0 tasks. Use false até a primeira imagem estar no ECR."
  type        = bool
  default     = false
}

variable "blue_green" {
  description = "true usa o blue/green nativo do ECS na API. false usa rolling update com circuit breaker."
  type        = bool
  default     = true
}

variable "github_repository" {
  description = "Repositório que pode enviar imagens ao ECR via OIDC (dono/nome)."
  type        = string
  default     = "JohnLDev/AWS-AI-DLC"
}

variable "create_github_oidc_provider" {
  description = "false se a conta já tem o provedor OIDC do GitHub."
  type        = bool
  default     = true
}

# --- Dimensionamento (decisões Q3, Q4 e Q5) ---

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_multi_az" {
  type    = bool
  default = true
}

variable "db_postgres_major_version" {
  type    = string
  default = "18"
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

variable "enable_interface_endpoints" {
  description = "VPC endpoints de interface (ECR, logs, Secrets Manager, SSM, Cognito). Cada um custa por zona."
  type        = bool
  default     = true
}

variable "nat_mode" {
  description = "per_az: NAT por zona e tasks privadas. none: sem NAT, tasks em sub-redes públicas com IP público (só teste)."
  type        = string
  default     = "per_az"
  validation {
    condition     = contains(["per_az", "none"], var.nat_mode)
    error_message = "nat_mode deve ser per_az ou none."
  }
}

variable "enable_waf" {
  description = "false remove o WAF do CloudFront (só teste)."
  type        = bool
  default     = true
}

variable "container_insights" {
  description = "Métricas por task (cobradas). false remove também os alarmes de tasks abaixo do mínimo."
  type        = bool
  default     = true
}

variable "log_retention_days" {
  description = "Retenção dos logs no CloudWatch e do bucket de logs da borda."
  type        = number
  default     = 90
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

variable "db_backup_retention_days" {
  type    = number
  default = 7
}

variable "db_performance_insights" {
  description = "Não existe em db.t4g.micro nem db.t4g.small."
  type        = bool
  default     = true
}

variable "db_enhanced_monitoring" {
  type    = bool
  default = true
}

variable "db_skip_final_snapshot" {
  description = "true apaga o banco sem snapshot final (só teste)."
  type        = bool
  default     = false
}

variable "deletion_protection" {
  description = "Protege RDS, ALB e Cognito contra remoção. Desligue só para destruir o ambiente."
  type        = bool
  default     = true
}

variable "secret_recovery_window_days" {
  description = "Janela de recuperação dos segredos apagados (0 apaga na hora)."
  type        = number
  default     = 7
}

# --- Configuração da aplicação (SSM) ---

variable "kyc_adapter" {
  description = "mock não chama a Didit. real exige DIDIT_WORKFLOW_ID e os segredos carregados (README)."
  type        = string
  default     = "mock"
  validation {
    condition     = contains(["mock", "real"], var.kyc_adapter)
    error_message = "kyc_adapter deve ser mock ou real."
  }
  validation {
    condition     = var.kyc_adapter == "mock" || var.didit_workflow_id != ""
    error_message = "kyc_adapter=real exige didit_workflow_id."
  }
}

variable "push_adapter" {
  type    = string
  default = "real"
  validation {
    condition     = contains(["mock", "real"], var.push_adapter)
    error_message = "push_adapter deve ser mock ou real."
  }
}

variable "flag_kyc_mock" {
  description = "Resolve o KYC de forma simulada. Só vale em workshop."
  type        = bool
  default     = true
}

variable "flag_phone_code_simulated" {
  description = "O envio real de SMS não existe: o código do telefone é simulado."
  type        = bool
  default     = true
}

variable "didit_workflow_id" {
  description = "ID do workflow na Didit (não é segredo). Vazio omite o parâmetro."
  type        = string
  default     = ""
}

variable "inject_expo_token" {
  description = "true injeta EXPO_ACCESS_TOKEN no worker. Carregue o valor antes (README)."
  type        = bool
  default     = false
}

variable "kyc_poll_interval_seconds" {
  type    = number
  default = 30
}

variable "kyc_poll_min_age_seconds" {
  type    = number
  default = 30
}

variable "kyc_retry_wait_seconds" {
  description = "Espera para refazer o KYC. Só vale em workshop (em produção são 3 meses)."
  type        = number
  default     = 120
}

variable "rate_limits" {
  description = "Limites de taxa da aplicação (RATE_LIMIT_*)."
  type        = map(number)
  default = {
    DRAFT_CREATE_PER_IP_HOUR        = 10
    CPF_DISTINCT_PER_IP_HOUR        = 20
    ACCOUNT_CREATE_PER_IP_HOUR      = 5
    PASSWORD_CHECK_PER_DRAFT_HOUR   = 20
    KYC_SESSION_PER_ACCOUNT_HOUR    = 5
    KYC_SDK_DONE_PER_ACCOUNT_HOUR   = 20
    PUSH_TOKEN_PER_ACCOUNT_HOUR     = 20
    KYC_RETRY_PER_ACCOUNT_HOUR      = 5
    ACCOUNT_READ_PER_ACCOUNT_MINUTE = 120
    WEBHOOK_PER_ORIGIN_MINUTE       = 600
    LOGIN_PER_IP_MINUTE             = 20
    LOGIN_CPF_DISTINCT_PER_IP_HOUR  = 100
    REFRESH_PER_IP_MINUTE           = 60
  }
}
