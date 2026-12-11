output "api_base_url" {
  description = "URL pública da API (CloudFront). Use no app (EXPO_PUBLIC_API_URL) e cadastre o webhook da Didit nela."
  value       = "https://${module.edge.cloudfront_domain_name}"
}

output "didit_webhook_url" {
  description = "URL a cadastrar no console da Didit."
  value       = "https://${module.edge.cloudfront_domain_name}/v1/webhooks/didit"
}

output "ecr_repository_url" {
  value = module.compute.ecr_repository_url
}

output "ecs_cluster" {
  value = module.compute.cluster_name
}

output "ops_task_families" {
  description = "Famílias das tarefas pontuais (db-bootstrap e migrate)."
  value       = module.compute.ops_task
}

output "task_subnet_ids" {
  description = "Sub-redes para aws ecs run-task."
  value       = module.network.task_subnet_ids
}

output "task_assign_public_ip" {
  description = "Se as tasks precisam de IP público (sem NAT)."
  value       = module.network.task_assign_public_ip
}

output "app_security_group_id" {
  description = "Security group para aws ecs run-task."
  value       = module.network.app_security_group_id
}

output "cognito_user_pool_id" {
  value = module.identity.user_pool_id
}

output "cognito_client_id" {
  value = module.identity.client_id
}

output "secret_arns" {
  description = "ARNs dos segredos (didit e expo precisam de valor carregado fora do Terraform)."
  value       = module.data.secret_arns
}

output "github_ecr_push_role_arn" {
  description = "Role que o GitHub Actions assume via OIDC para enviar imagens."
  value       = module.cicd.ecr_push_role_arn
}

output "dashboard_name" {
  value = module.observability.dashboard_name
}

output "nat_public_ips" {
  value = module.network.nat_public_ips
}
