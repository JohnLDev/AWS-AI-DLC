/**
 * Máscaras de entrada (U2-NFR-USA-02). Cada máscara formata o que a pessoa digita,
 * e a função de leitura correspondente devolve o valor canônico enviado ao backend.
 */

const onlyDigits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);

/** CPF progressivo: 000.000.000-00 */
export function maskCpfInput(value: string): string {
  const d = onlyDigits(value, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** Data progressiva: DD/MM/AAAA */
export function maskDateInput(value: string): string {
  const d = onlyDigits(value, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** DD/MM/AAAA para AAAA-MM-DD. Devolve null se incompleta. A validade da data é verificada em `age.ts`. */
export function brDateToIso(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
}

export function isoDateToBr(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : null;
}

/** Celular progressivo: (DD) 9XXXX-XXXX */
export function maskPhoneInput(value: string): string {
  const d = onlyDigits(value, 11);
  if (d.length === 0) return '';
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** CEP progressivo: 00000-000 */
export function maskCepInput(value: string): string {
  const d = onlyDigits(value, 8);
  return d.length <= 5 ? d : `${d.slice(0, 5)}-${d.slice(5)}`;
}

export function normalizeCep(value: string): string | null {
  const d = value.replace(/\D/g, '');
  return d.length === 8 ? d : null;
}

/** Centavos para "R$ 1.234,56". */
export function formatCentsBrl(cents: number): string {
  if (!Number.isInteger(cents) || cents < 0) throw new Error('cents must be a non-negative integer');
  const reais = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${reais},${String(cents % 100).padStart(2, '0')}`;
}

/** Entrada de moeda: os dígitos digitados são centavos ("123456" vira R$ 1.234,56). */
export function parseBrlInputToCents(value: string): number {
  const digits = value
    .replace(/\D/g, '')
    .replace(/^0+(?=\d)/, '')
    .slice(0, 13);
  return digits ? Number(digits) : 0;
}

export function maskBrlInput(value: string): string {
  return formatCentsBrl(parseBrlInputToCents(value));
}
