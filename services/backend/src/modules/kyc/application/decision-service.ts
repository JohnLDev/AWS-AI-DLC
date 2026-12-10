import { randomUUID } from 'node:crypto';
import type { AccountStatus } from '@kyc/shared';
import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import type { KycMetrics } from '../../../platform/observability/kyc-metrics';
import type { StatusOrigin } from '../../account/domain/account';
import {
  decisionToStatus,
  evaluateTransition,
  isFinalDecision,
  type KycDecision,
} from '../../account/domain/status-machine';
import { mockPolicyForCpf } from '../domain/mock-policy';
import type { ProviderOutcome } from '../domain/provider-outcome';
import { withEnded, withInReview, withResolved, type KycSession } from '../domain/session';
import type { EventOutcome, EventSource, KycStore } from './ports';

export interface DecisionInput {
  /** `event_id` da Didit, ou o identificador sintético da consulta e do mock (R-WHK-08). */
  eventId: string;
  source: EventSource;
  /** Sessão local já encontrada pelo chamador. */
  sessionId: string;
  accountId: string;
  /** Status original do provedor, para o registro do evento. */
  providerStatus: string;
  /** Só `DECISION` e `SESSION_ENDED` chegam aqui. Os outros resultados o chamador trata. */
  outcome: Extract<ProviderOutcome, { kind: 'DECISION' | 'SESSION_ENDED' }>;
  /** `vendor_data` do webhook. Quando informado, precisa ser a conta da sessão (R-WHK-07). */
  vendorData?: string | null;
  /** Rotina de revisão do mock: aplica a decisão final do CPF (8 aprova e 9 nega), em vez da inicial. */
  mockFinal?: boolean;
}

export type DecisionResult =
  | { kind: 'DUPLICATE' }
  | { kind: 'APPLIED'; from: AccountStatus; to: AccountStatus; origin: StatusOrigin; decision: KycDecision }
  | { kind: 'NO_CHANGE' }
  | { kind: 'SESSION_ENDED'; providerStatus: string }
  | { kind: 'SESSION_SUPERSEDED' }
  | { kind: 'VENDOR_MISMATCH' }
  | { kind: 'INVALID_TRANSITION'; from: AccountStatus; to: AccountStatus };

export interface DecisionServiceDeps {
  store: KycStore;
  clock: Clock;
  logger: Logger;
  metrics: KycMetrics;
  /** `ADAPTER_KYC=mock` ou `FLAG_KYC_MOCK=true`: a decisão passa a vir do CPF (R-DEC-02). */
  mockActive: boolean;
  newId?: () => string;
}

/**
 * Aplicação da decisão (F-U3-5, comum ao webhook, à consulta periódica e ao mock). Uma transação curta, sempre na ordem
 * conta e depois sessão, que grava o `event_id` (idempotência), o novo status, o histórico, a sessão e o evento do
 * outbox. As métricas só saem depois do commit.
 */
export class KycDecisionService {
  private readonly newId: () => string;

  constructor(private readonly deps: DecisionServiceDeps) {
    this.newId = deps.newId ?? randomUUID;
  }

  async apply(input: DecisionInput): Promise<DecisionResult> {
    const now = this.deps.clock.now();
    const { result, session } = await this.deps.store.run(async (tx) => {
      const account = await tx.lockAccount(input.accountId);
      if (!account) throw new Error('account not found for a known session');

      const recorded = await tx.recordEvent({
        eventId: input.eventId,
        sessionId: input.sessionId,
        source: input.source,
        providerStatus: input.providerStatus,
        outcome: 'NO_CHANGE',
        receivedAt: now,
      });
      if (!recorded) return { result: { kind: 'DUPLICATE' } as DecisionResult, session: null };

      const finish = async (outcome: EventOutcome, result: DecisionResult, current: KycSession | null) => {
        await tx.setEventOutcome(input.eventId, outcome, input.sessionId);
        return { result, session: current };
      };

      const session = await tx.lockSession(input.sessionId);
      if (!session) return finish('SESSION_UNKNOWN', { kind: 'NO_CHANGE' }, null);
      if (input.vendorData !== undefined && input.vendorData !== session.accountId) {
        return finish('VENDOR_MISMATCH', { kind: 'VENDOR_MISMATCH' }, session);
      }
      if (session.status === 'SUBSTITUIDA')
        return finish('SESSION_SUPERSEDED', { kind: 'SESSION_SUPERSEDED' }, session);

      if (input.outcome.kind === 'SESSION_ENDED') {
        const ended = withEnded(session, now, input.providerStatus);
        if (ended !== session) await tx.saveSession(ended);
        return ended === session
          ? finish('NO_CHANGE', { kind: 'NO_CHANGE' }, session)
          : finish('SESSION_ENDED', { kind: 'SESSION_ENDED', providerStatus: input.providerStatus }, ended);
      }

      const { decision, origin } = this.resolveDecision(input, account.cpf);
      const target = decisionToStatus(decision);
      const verdict = evaluateTransition(account.status, target, 'DECISION');

      if (verdict === 'INVALID') {
        return finish(
          'INVALID_TRANSITION',
          { kind: 'INVALID_TRANSITION', from: account.status, to: target },
          session,
        );
      }

      const updated = this.sessionAfterDecision(session, decision, now, input.providerStatus);
      if (updated !== session) await tx.saveSession(updated);
      if (verdict === 'NO_CHANGE') return finish('NO_CHANGE', { kind: 'NO_CHANGE' }, updated);

      await tx.changeStatus({
        accountId: account.id,
        from: account.status,
        to: target,
        origin,
        eventId: input.eventId,
        now,
        historyId: this.newId(),
      });
      return finish(
        'APPLIED',
        { kind: 'APPLIED', from: account.status, to: target, origin, decision },
        session,
      );
    });

    this.report(input, result, session, now);
    return result;
  }

  /** R-DEC-02: com o mock ativo, a decisão do provedor é trocada pela do CPF, e a origem passa a ser `mock`. */
  private resolveDecision(
    input: DecisionInput,
    cpf: string,
  ): { decision: KycDecision; origin: StatusOrigin } {
    const outcome = input.outcome as Extract<ProviderOutcome, { kind: 'DECISION' }>;
    if (input.mockFinal) return { decision: mockPolicyForCpf(cpf).final, origin: 'mock' };
    if (this.deps.mockActive) return { decision: mockPolicyForCpf(cpf).initial, origin: 'mock' };
    return {
      decision: outcome.decision,
      origin: input.source === 'webhook' ? 'webhook' : 'consulta_periodica',
    };
  }

  /** R-DEC-03. */
  private sessionAfterDecision(
    session: KycSession,
    decision: KycDecision,
    now: Date,
    providerStatus: string,
  ) {
    return isFinalDecision(decision)
      ? withResolved(session, now, providerStatus)
      : withInReview(session, now, providerStatus);
  }

  private report(input: DecisionInput, result: DecisionResult, session: KycSession | null, now: Date): void {
    const { logger, metrics } = this.deps;
    switch (result.kind) {
      case 'APPLIED': {
        metrics.decision(result.decision, result.origin);
        const started = session?.sdkFinishedAt;
        if (isFinalDecision(result.decision) && started) {
          metrics.timeToDecision(result.decision, (now.getTime() - started.getTime()) / 1000);
        }
        return;
      }
      case 'INVALID_TRANSITION':
        metrics.invalidTransition();
        logger.warn(
          { code: 'INVALID_TRANSITION', from: result.from, to: result.to, source: input.source },
          'kyc transition refused',
        );
        return;
      case 'VENDOR_MISMATCH':
        metrics.webhookRejected('VENDOR_MISMATCH');
        logger.warn(
          { code: 'VENDOR_MISMATCH', source: input.source },
          'kyc event does not match the session account',
        );
        return;
      case 'SESSION_ENDED':
        metrics.sessionEnded(result.providerStatus);
        return;
      default:
        return;
    }
  }
}
