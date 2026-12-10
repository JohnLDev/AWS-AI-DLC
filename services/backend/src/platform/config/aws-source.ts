import { GetParametersByPathCommand, SSMClient } from '@aws-sdk/client-ssm';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/**
 * Lê configuração do SSM Parameter Store (por caminho) e segredos do Secrets Manager (JSON).
 * Usado só com CONFIG_SOURCE=aws, quando a infraestrutura da U1b existir. Os valores entram
 * como variáveis de ambiente antes da validação do schema.
 */
export async function loadFromAws(
  path: string,
  secretId: string | undefined,
): Promise<Record<string, string>> {
  const values: Record<string, string> = {};
  const ssm = new SSMClient({});
  let nextToken: string | undefined;
  do {
    const page = await ssm.send(
      new GetParametersByPathCommand({
        Path: path,
        Recursive: true,
        WithDecryption: true,
        NextToken: nextToken,
      }),
    );
    for (const parameter of page.Parameters ?? []) {
      const key = parameter.Name?.split('/').pop();
      if (key && parameter.Value !== undefined) values[key] = parameter.Value;
    }
    nextToken = page.NextToken;
  } while (nextToken);

  if (secretId) {
    const secrets = new SecretsManagerClient({});
    const secret = await secrets.send(new GetSecretValueCommand({ SecretId: secretId }));
    const parsed: unknown = JSON.parse(secret.SecretString ?? '{}');
    if (parsed && typeof parsed === 'object') {
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'string') values[key] = value;
      }
    }
  }
  return values;
}
