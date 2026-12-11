# Teste offline (sem credenciais): monta o plano com provedores simulados.
# Rode com: terraform test (depois de terraform init -backend=false).

mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["us-east-1a", "us-east-1b", "us-east-1c"]
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
  mock_data "aws_region" {
    defaults = {
      region = "us-east-1"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = {
      arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:mock-AbCdEf"
    }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn = "arn:aws:kms:us-east-1:123456789012:key/11111111-2222-3333-4444-555555555555"
    }
  }
  mock_resource "aws_db_instance" {
    defaults = {
      master_user_secret = [{
        secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds-AbCdEf"
      }]
    }
  }
}

mock_provider "random" {}

variables {
  aws_account_id = "123456789012"
  alert_emails   = ["alerta@example.com"]
}

run "plan_padrao" {
  command = plan

  assert {
    condition     = output.ops_task_families.migrate_family == "kyc-workshop-migrate"
    error_message = "A tarefa de migração deve se chamar kyc-workshop-migrate."
  }
}

run "plan_rolling_com_didit_real" {
  command = plan

  variables {
    blue_green        = false
    kyc_adapter       = "real"
    didit_workflow_id = "workflow-de-teste"
    inject_expo_token = true
  }
}

run "kyc_real_exige_workflow" {
  command = plan

  variables {
    kyc_adapter = "real"
  }

  expect_failures = [var.kyc_adapter]
}
