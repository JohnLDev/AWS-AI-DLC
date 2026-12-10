import type { ColumnType } from 'kysely';
import type { PlatformDatabase } from '../platform/db/schema';

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type BigintColumn = ColumnType<number, number | bigint, number | bigint>;

export interface RegistrationDraftsTable {
  id: string;
  token_hash: string;
  cpf: string | null;
  full_name: string | null;
  birth_date: ColumnType<string | null, string | null, string | null>;
  email: string | null;
  monthly_income_cents: ColumnType<string | null, number | null, number | null>;
  cep: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  uf: string | null;
  phone_e164: string | null;
  phone_verified_at: ColumnType<Date | null, Date | string | null, Date | string | null>;
  consents: ColumnType<unknown, string, string>;
  created_at: Timestamp;
  updated_at: Timestamp;
  expires_at: Timestamp;
  completed_at: ColumnType<Date | null, Date | string | null, Date | string | null>;
  account_id: string | null;
}

export interface PhoneVerificationCodesTable {
  id: string;
  draft_id: string;
  phone_e164: string;
  code_hash: string;
  attempts: number;
  expires_at: Timestamp;
  consumed_at: ColumnType<Date | null, Date | string | null, Date | string | null>;
  invalidated_at: ColumnType<Date | null, Date | string | null, Date | string | null>;
  created_at: Timestamp;
}

export interface ConsentDocumentsTable {
  document_type: string;
  version: string;
  title: string;
  content: string;
  content_hash: string;
  published_at: Timestamp;
}

export interface ConsentDocumentCurrentTable {
  document_type: string;
  version: string;
}

export interface ConsentRecordsTable {
  id: string;
  account_id: string;
  document_type: string;
  document_version: string;
  document_hash: string;
  accepted_at: Timestamp;
  record_hash: string;
  record_hash_version: number;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface AccountsTable {
  id: string;
  cpf: string;
  full_name: string;
  birth_date: ColumnType<string, string, string>;
  email: string;
  monthly_income_cents: BigintColumn;
  cep: string;
  street: string;
  number: string;
  complement: string | null;
  district: string;
  city: string;
  uf: string;
  phone_e164: string;
  phone_verified_at: Timestamp;
  status: string;
  kyc_retry_count: ColumnType<number, number | undefined, number>;
  created_at: ColumnType<Date, Date | string | undefined, Date | string>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AccountStatusHistoryTable {
  id: string;
  account_id: string;
  from_status: string | null;
  to_status: string;
  origin: string;
  event_id: string | null;
  occurred_at: Timestamp;
}

export interface RateLimitCountersTable {
  bucket: string;
  subject_hash: string;
  window_start: Timestamp;
  count: number;
}

export interface IdentityIntentsTable {
  account_id: string;
  created_at: Timestamp;
  failed_attempts: ColumnType<number, number | undefined, number>;
}

type NullableTimestamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;

export interface KycSessionsTable {
  id: string;
  account_id: string;
  provider: 'didit' | 'mock';
  provider_session_id: string;
  status: 'ABERTA' | 'SDK_CONCLUIDO' | 'EM_ANALISE' | 'RESOLVIDA' | 'ENCERRADA' | 'SUBSTITUIDA';
  provider_status: ColumnType<string | null, string | null | undefined, string | null>;
  attempt: ColumnType<number, number | undefined, number>;
  created_at: ColumnType<Date, Date | string | undefined, Date | string>;
  sdk_finished_at: NullableTimestamp;
  in_review_at: NullableTimestamp;
  last_polled_at: NullableTimestamp;
  resolved_at: NullableTimestamp;
  poll_stopped_at: NullableTimestamp;
}

export interface KycProcessedEventsTable {
  event_id: string;
  session_id: ColumnType<string | null, string | null | undefined, string | null>;
  source: 'webhook' | 'consulta_periodica' | 'mock';
  provider_status: string;
  outcome:
    | 'APPLIED'
    | 'NO_CHANGE'
    | 'SESSION_ENDED'
    | 'SESSION_UNKNOWN'
    | 'SESSION_SUPERSEDED'
    | 'VENDOR_MISMATCH'
    | 'INVALID_TRANSITION'
    | 'IGNORED_STATUS';
  received_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface PushTokensTable {
  account_id: string;
  token: string;
  platform: 'ios' | 'android';
  created_at: ColumnType<Date, Date | string | undefined, Date | string>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface LoginLockoutsTable {
  cpf_key: string;
  consecutive_failures: ColumnType<number, number | undefined, number>;
  level: ColumnType<number, number | undefined, number>;
  locked_until: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  last_failure_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, Date | string>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}
export interface RefreshTokenFamiliesTable {
  token_hash: string;
  family_id: string;
  account_id: string;
  family_started_at: ColumnType<Date, Date | string, Date | string>;
  issued_at: ColumnType<Date, Date | string, Date | string>;
  replaced_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}
export interface Database extends PlatformDatabase {
  registration_drafts: RegistrationDraftsTable;
  phone_verification_codes: PhoneVerificationCodesTable;
  consent_documents: ConsentDocumentsTable;
  consent_document_current: ConsentDocumentCurrentTable;
  consent_records: ConsentRecordsTable;
  accounts: AccountsTable;
  account_status_history: AccountStatusHistoryTable;
  rate_limit_counters: RateLimitCountersTable;
  identity_intents: IdentityIntentsTable;
  kyc_sessions: KycSessionsTable;
  kyc_processed_events: KycProcessedEventsTable;
  push_tokens: PushTokensTable;
  login_lockouts: LoginLockoutsTable;
  refresh_token_families: RefreshTokenFamiliesTable;
}
