#!/usr/bin/env bash
# Roda uma tarefa pontual no ECS (db-bootstrap ou migrate) e mostra o resultado.
# Uso: infra/scripts/run-ops-task.sh db-bootstrap|migrate
# Requer credenciais AWS ativas (AWS_PROFILE), terraform já inicializado em infra/environments/workshop e jq.
set -euo pipefail

task="${1:-}"
if [[ "$task" != "db-bootstrap" && "$task" != "migrate" ]]; then
  echo "Uso: $0 db-bootstrap|migrate" >&2
  exit 2
fi

cd "$(dirname "$0")/../environments/workshop"
cluster="$(terraform output -raw ecs_cluster)"
subnets="$(terraform output -json task_subnet_ids | jq -r 'join(",")')"
security_group="$(terraform output -raw app_security_group_id)"
public_ip="DISABLED"
if [[ "$(terraform output -raw task_assign_public_ip)" == "true" ]]; then public_ip="ENABLED"; fi
family="$(terraform output -json ops_task_families | jq -r --arg t "$task" 'if $t == "migrate" then .migrate_family else .db_bootstrap_family end')"

echo "Iniciando ${family} no cluster ${cluster}..."
task_arn="$(aws ecs run-task \
  --cluster "$cluster" \
  --launch-type FARGATE \
  --task-definition "$family" \
  --network-configuration "awsvpcConfiguration={subnets=[${subnets}],securityGroups=[${security_group}],assignPublicIp=${public_ip}}" \
  --query 'tasks[0].taskArn' --output text)"
echo "Tarefa: ${task_arn}"

aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task_arn"
exit_code="$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task_arn" \
  --query 'tasks[0].containers[0].exitCode' --output text)"

echo "--- Logs (/kyc/workshop/ops) ---"
aws logs tail "/kyc/workshop/ops" --since 15m --format short || true

if [[ "$exit_code" != "0" ]]; then
  echo "A tarefa terminou com código ${exit_code}." >&2
  aws ecs describe-tasks --cluster "$cluster" --tasks "$task_arn" \
    --query 'tasks[0].{parada:stoppedReason,container:containers[0].reason}' --output table >&2
  exit 1
fi
echo "Concluído com sucesso."
