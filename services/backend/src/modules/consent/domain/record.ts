import { createHash } from 'node:crypto';
import type { DocumentType } from '@kyc/shared';

/** R-CON-05 (U2): hash do registro sobre um JSON canônico versionado. */
export const RECORD_HASH_VERSION = 1;

export interface ConsentRecord {
  id: string;
  accountId: string;
  documentType: DocumentType;
  documentVersion: string;
  documentHash: string;
  /** ISO 8601 com milissegundos e `Z`. */
  acceptedAt: string;
}

export interface StoredConsentRecord extends ConsentRecord {
  recordHash: string;
  recordHashVersion: number;
}

const CANONICAL_KEYS = [
  'accountId',
  'acceptedAt',
  'documentHash',
  'documentType',
  'documentVersion',
  'id',
] as const;

export function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/** Chaves em ordem alfabética, sem espaços, UTF-8. */
export function canonicalRecordJson(record: ConsentRecord): string {
  const normalized: Record<string, string> = {};
  for (const key of CANONICAL_KEYS)
    normalized[key] = key === 'acceptedAt' ? new Date(record.acceptedAt).toISOString() : record[key];
  return JSON.stringify(normalized);
}

export function parseCanonicalRecord(json: string): ConsentRecord {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  const keys = Object.keys(parsed);
  if (keys.length !== CANONICAL_KEYS.length || keys.some((key, i) => key !== CANONICAL_KEYS[i])) {
    throw new Error('not a canonical consent record');
  }
  return parsed as unknown as ConsentRecord;
}

export function computeRecordHash(record: ConsentRecord): string {
  return sha256Hex(canonicalRecordJson(record));
}

export function sealRecord(record: ConsentRecord): StoredConsentRecord {
  return { ...record, recordHash: computeRecordHash(record), recordHashVersion: RECORD_HASH_VERSION };
}

/** R-CON-07: confere os dois hashes da prova. */
export function verifyRecord(record: StoredConsentRecord, documentContent: string) {
  return {
    documentHashMatches: sha256Hex(documentContent) === record.documentHash,
    recordHashMatches:
      record.recordHashVersion === RECORD_HASH_VERSION && computeRecordHash(record) === record.recordHash,
  };
}
