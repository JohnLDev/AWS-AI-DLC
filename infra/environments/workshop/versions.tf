terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Configuração parcial: o bucket e a região vêm do arquivo backend.hcl (veja backend.hcl.example).
  # O lock é nativo do S3 (use_lockfile), sem tabela DynamoDB.
  backend "s3" {}
}

provider "aws" {
  region = var.aws_region
  # Trava de segurança: o Terraform recusa aplicar em qualquer conta que não seja a dedicada.
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      Project     = "kyc-onboarding"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}
