terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
    random = {
      source = "hashicorp/random"
    }
  }
}

variable "name" {
  type = string
}

variable "environment" {
  description = "Nome do ambiente, usado no caminho dos segredos (kyc/<ambiente>/...)."
  type        = string
}

variable "data_subnet_ids" {
  type = list(string)
}

variable "db_security_group_id" {
  type = string
}

variable "instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "postgres_major_version" {
  description = "Versão major do PostgreSQL. A família do parameter group acompanha."
  type        = string
  default     = "18"
}

variable "allocated_storage_gb" {
  type    = number
  default = 20
}

variable "max_allocated_storage_gb" {
  type    = number
  default = 100
}

variable "multi_az" {
  type    = bool
  default = true
}

variable "backup_retention_days" {
  type    = number
  default = 7
}

variable "performance_insights" {
  description = "Performance Insights. Não existe em db.t4g.micro nem db.t4g.small."
  type        = bool
  default     = true
}

variable "enhanced_monitoring" {
  description = "Monitoramento avançado do RDS (métricas do sistema operacional a cada 60 s, cobrado como logs)."
  type        = bool
  default     = true
}

variable "skip_final_snapshot" {
  description = "true apaga o banco sem snapshot final (só para teste)."
  type        = bool
  default     = false
}

variable "deletion_protection" {
  type    = bool
  default = true
}

variable "secret_recovery_window_days" {
  description = "Janela de recuperação dos segredos apagados (7 a 30; 0 apaga na hora)."
  type        = number
  default     = 7
}

variable "database_name" {
  type    = string
  default = "kyc"
}

locals {
  secret_prefix = "kyc/${var.environment}"
}

# --- Chave KMS ---------------------------------------------------------------
# Uma chave gerenciada pelo cliente para RDS, Secrets Manager e SSM SecureString.
# A política padrão delega o acesso ao IAM da conta; cada role recebe só o que precisa.

data "aws_caller_identity" "current" {}

resource "aws_kms_key" "data" {
  description             = "${var.name}: dados em repouso (RDS, segredos, parametros)"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_kms_alias" "data" {
  name          = "alias/${var.name}-data"
  target_key_id = aws_kms_key.data.key_id
}

# --- RDS ---------------------------------------------------------------------

resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.data_subnet_ids
}

resource "aws_db_parameter_group" "this" {
  name_prefix = "${var.name}-pg${var.postgres_major_version}-"
  family      = "postgres${var.postgres_major_version}"
  description = "PostgreSQL ${var.postgres_major_version} com TLS obrigatorio"

  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
  parameter {
    name  = "log_connections"
    value = "1"
  }
  parameter {
    name  = "log_disconnections"
    value = "1"
  }

  lifecycle {
    create_before_destroy = true
  }
}

data "aws_iam_policy_document" "monitoring_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["monitoring.rds.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "rds_monitoring" {
  name               = "${var.name}-rds-monitoring"
  assume_role_policy = data.aws_iam_policy_document.monitoring_assume.json
}

resource "aws_iam_role_policy_attachment" "rds_monitoring" {
  role       = aws_iam_role.rds_monitoring.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonRDSEnhancedMonitoringRole"
}

resource "aws_db_instance" "this" {
  identifier     = var.name
  engine         = "postgres"
  engine_version = var.postgres_major_version
  instance_class = var.instance_class

  db_name  = var.database_name
  username = "kyc_admin"
  port     = 5432
  # A senha do usuário administrador é gerada e guardada pelo RDS no Secrets Manager.
  manage_master_user_password   = true
  master_user_secret_kms_key_id = aws_kms_key.data.arn

  allocated_storage     = var.allocated_storage_gb
  max_allocated_storage = var.max_allocated_storage_gb
  storage_type          = "gp3"
  storage_encrypted     = true
  kms_key_id            = aws_kms_key.data.arn

  multi_az               = var.multi_az
  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [var.db_security_group_id]
  publicly_accessible    = false
  parameter_group_name   = aws_db_parameter_group.this.name

  backup_retention_period      = var.backup_retention_days
  backup_window                = "05:00-06:00"
  maintenance_window           = "sun:06:30-sun:07:30"
  auto_minor_version_upgrade   = true
  copy_tags_to_snapshot        = true
  deletion_protection          = var.deletion_protection
  skip_final_snapshot          = var.skip_final_snapshot
  final_snapshot_identifier    = var.skip_final_snapshot ? null : "${var.name}-final"
  delete_automated_backups     = false
  performance_insights_enabled = var.performance_insights

  performance_insights_kms_key_id = var.performance_insights ? aws_kms_key.data.arn : null
  monitoring_interval             = var.enhanced_monitoring ? 60 : 0
  monitoring_role_arn             = var.enhanced_monitoring ? aws_iam_role.rds_monitoring.arn : null
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]

  lifecycle {
    ignore_changes = [final_snapshot_identifier]
  }
}

# --- Segredos ----------------------------------------------------------------
# Senhas geradas aqui nunca aparecem em variável nem em arquivo; ficam no state (bucket privado e criptografado)
# e no Secrets Manager. Os valores dos provedores externos (Didit, Expo) entram por fora, com o AWS CLI.

resource "random_password" "db_app" {
  length  = 32
  special = false
}

resource "random_password" "db_migrator" {
  length  = 32
  special = false
}

resource "random_password" "phone_code_pepper" {
  length  = 48
  special = false
}

resource "random_password" "rate_limit_pepper" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret" "db_app" {
  name                    = "${local.secret_prefix}/db-app"
  description             = "Credencial do papel kyc_app (API e worker)"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = var.secret_recovery_window_days
}

resource "aws_secretsmanager_secret_version" "db_app" {
  secret_id = aws_secretsmanager_secret.db_app.id
  secret_string = jsonencode({
    password     = random_password.db_app.result
    DATABASE_URL = "postgresql://kyc_app:${random_password.db_app.result}@${aws_db_instance.this.address}:${aws_db_instance.this.port}/${var.database_name}"
  })
}

resource "aws_secretsmanager_secret" "db_migrator" {
  name                    = "${local.secret_prefix}/db-migrator"
  description             = "Credencial do papel kyc_migrator (migracoes)"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = var.secret_recovery_window_days
}

resource "aws_secretsmanager_secret_version" "db_migrator" {
  secret_id = aws_secretsmanager_secret.db_migrator.id
  secret_string = jsonencode({
    password     = random_password.db_migrator.result
    DATABASE_URL = "postgresql://kyc_migrator:${random_password.db_migrator.result}@${aws_db_instance.this.address}:${aws_db_instance.this.port}/${var.database_name}"
  })
}

resource "aws_secretsmanager_secret" "peppers" {
  name                    = "${local.secret_prefix}/peppers"
  description             = "PHONE_CODE_PEPPER e RATE_LIMIT_PEPPER (devem ser diferentes entre si)"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = var.secret_recovery_window_days
}

resource "aws_secretsmanager_secret_version" "peppers" {
  secret_id = aws_secretsmanager_secret.peppers.id
  secret_string = jsonencode({
    PHONE_CODE_PEPPER = random_password.phone_code_pepper.result
    RATE_LIMIT_PEPPER = random_password.rate_limit_pepper.result
  })
}

# Segredos de terceiros: o Terraform cria o recipiente com valor de marcação; o valor real vem de
# `aws secretsmanager put-secret-value` (README). O ignore_changes impede o Terraform de sobrescrever.
resource "aws_secretsmanager_secret" "didit" {
  name                    = "${local.secret_prefix}/didit"
  description             = "DIDIT_API_KEY e DIDIT_WEBHOOK_SECRET (valores carregados fora do Terraform)"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = var.secret_recovery_window_days
}

resource "aws_secretsmanager_secret_version" "didit" {
  secret_id = aws_secretsmanager_secret.didit.id
  secret_string = jsonencode({
    DIDIT_API_KEY        = "REPLACE_ME"
    DIDIT_WEBHOOK_SECRET = "REPLACE_ME"
  })
  lifecycle {
    ignore_changes = [secret_string]
  }
}

resource "aws_secretsmanager_secret" "expo" {
  name                    = "${local.secret_prefix}/expo"
  description             = "EXPO_ACCESS_TOKEN (valor carregado fora do Terraform)"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = var.secret_recovery_window_days
}

resource "aws_secretsmanager_secret_version" "expo" {
  secret_id     = aws_secretsmanager_secret.expo.id
  secret_string = jsonencode({ EXPO_ACCESS_TOKEN = "REPLACE_ME" })
  lifecycle {
    ignore_changes = [secret_string]
  }
}

output "kms_key_arn" {
  value = aws_kms_key.data.arn
}

output "db_instance_id" {
  value = aws_db_instance.this.identifier
}

output "db_address" {
  value = aws_db_instance.this.address
}

output "db_port" {
  value = aws_db_instance.this.port
}

output "db_name" {
  value = var.database_name
}

output "db_admin_user" {
  value = aws_db_instance.this.username
}

output "db_master_secret_arn" {
  description = "Segredo do usuário administrador, gerenciado pelo RDS."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "secret_arns" {
  value = {
    db_app      = aws_secretsmanager_secret.db_app.arn
    db_migrator = aws_secretsmanager_secret.db_migrator.arn
    peppers     = aws_secretsmanager_secret.peppers.arn
    didit       = aws_secretsmanager_secret.didit.arn
    expo        = aws_secretsmanager_secret.expo.arn
  }
}
