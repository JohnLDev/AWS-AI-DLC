import { createHash } from 'node:crypto';

/** k-anonimato da Pwned Passwords (R-PWD-04): só os 5 primeiros caracteres do SHA-1 saem do servidor. */
export function pwnedRange(password: string): { prefix: string; suffix: string } {
  const hash = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  return { prefix: hash.slice(0, 5), suffix: hash.slice(5) };
}

/** Linhas `SUFIXO:CONTAGEM`. Com `Add-Padding`, linhas de contagem 0 são enchimento e são ignoradas. */
export function rangeContainsSuffix(body: string, suffix: string): boolean {
  for (const line of body.split(/\r?\n/)) {
    const [candidate, count] = line.trim().split(':');
    if (candidate?.toUpperCase() === suffix && Number(count) > 0) return true;
  }
  return false;
}
