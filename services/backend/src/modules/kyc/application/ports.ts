import type { AccountStatusTx } from '../../account/application/ports';
import type { KycSession, KycProviderName } from '../domain/session';
import type { ProviderOutcome } from '../domain/provider-outcome';

export interface CreatedProviderSession {
  providerSessionId: string;
  /** Token que vai ao app. O `providerSessionId` nunca vai. */
  sessionToken: string;
  provider: KycProviderName;
}

export interface ProviderDecision {
  outcome: ProviderOutcome;
  /** Status original do provedor (por exemplo `In Review`), usado no `event_id` e no diagnóstico. */
  providerStatus: string;
}

/** Adapters: `DiditKycProvider` e `MockKycProvider`. As falhas lançam os erros de `provider-errors.ts`. */
export interface KycProvider {
  createSession(input: { accountId: string }): Promise<CreatedProviderSession>;
  /** `sdkFinished` existe para o mock (R-MCK-02). A Didit real o ignora. */
  getDecision(input: { providerSessionId: string; sdkFinished: boolean }): Promise<ProviderDecision>;
}

export type EventSource = 'webhook' | 'consulta_periodica' | 'mock';
export type EventOutcome =
  | 'APPLIED'
  | 'NO_CHANGE'
  | 'SESSION_ENDED'
  | 'SESSION_UNKNOWN'
  | 'SESSION_SUPERSEDED'
  | 'VENDOR_MISMATCH'
  | 'INVALID_TRANSITION'
  | 'IGNORED_STATUS';

export interface ProcessedEvent {
  eventId: string;
  sessionId: string | null;
  source: EventSource;
  providerStatus: string;
  outcome: EventOutcome;
  receivedAt: Date;
}

/** Operações da transação de decisão e de sessão. A ordem de bloqueio é sempre conta e depois sessão. */
export interface KycTx extends AccountStatusTx {
  lockSession(sessionId: string): Promise<KycSession | null>;
  /** Sessão ativa da conta, bloqueada para escrita. Chamar depois de `lockAccount`. */
  lockActiveSession(accountId: string): Promise<KycSession | null>;
  insertSession(session: KycSession): Promise<void>;
  saveSession(session: KycSession): Promise<void>;
  /** Marca as sessões ativas da conta como substituídas (R-SES-01). */
  supersedeActiveSessions(accountId: string, now: Date): Promise<void>;
  /** Insere o evento. Devolve `false` se o `event_id` já existia (evento repetido, R-WHK-08). */
  recordEvent(event: ProcessedEvent): Promise<boolean>;
  setEventOutcome(eventId: string, outcome: EventOutcome, sessionId: string | null): Promise<void>;
}

export interface PollCandidateQuery {
  now: Date;
  /** Atraso mínimo depois do aviso de conclusão do SDK (R-REC-01). */
  minAgeSeconds: number;
  /** Atraso depois da criação, para sessão sem aviso de conclusão (R-REC-02). */
  unfinishedAfterSeconds: number;
  limit: number;
}

export interface MockReviewCandidate {
  accountId: string;
  providerSessionId: string;
}

export interface KycStore {
  run<T>(work: (tx: KycTx) => Promise<T>): Promise<T>;
  findSessionByProviderId(provider: KycProviderName, providerSessionId: string): Promise<KycSession | null>;
  findActiveSession(accountId: string): Promise<KycSession | null>;
  /** Candidatas da consulta periódica (R-REC-01 a 03). Usa `FOR UPDATE SKIP LOCKED` e libera as travas ao voltar. */
  selectPollCandidates(query: PollCandidateQuery): Promise<KycSession[]>;
  /** Contas `EM_ANALISE` cuja última entrada nesse status foi do mock e é mais antiga que o atraso (R-MCK-03). */
  selectMockReviewCandidates(input: {
    now: Date;
    delaySeconds: number;
    limit: number;
  }): Promise<MockReviewCandidate[]>;
  /** Registra um evento sem sessão (`SESSION_UNKNOWN`), fora de qualquer transação de decisão. */
  recordStandaloneEvent(event: ProcessedEvent): Promise<boolean>;
  deleteEventsReceivedBefore(before: Date, limit: number): Promise<number>;
}
