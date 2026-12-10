import type { z } from 'zod';
import { Errors, type FieldError } from './problem';

/** R2.5: lista os campos inválidos e o código de cada erro, sem repetir o valor enviado. */
export function validate<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: FieldError[] = result.error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : '(root)',
    code: issue.code.toUpperCase(),
  }));
  throw Errors.validation(fields);
}
