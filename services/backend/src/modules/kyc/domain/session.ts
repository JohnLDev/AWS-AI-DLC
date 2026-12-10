export type KycSessionStatus =
  'ABERTA' | 'SDK_CONCLUIDO' | 'EM_ANALISE' | 'RESOLVIDA' | 'ENCERRADA' | 'SUBSTITUIDA';
export type KycProviderName = 'didit' | 'mock';

export const ACTIVE_SESSION_STATUSES = ['ABERTA', 'SDK_CONCLUIDO', 'EM_ANALISE'] as const;

export interface KycSession {
  id: string;
  accountId: string;
  provider: KycProviderName;
  providerSessionId: string;
  status: KycSessionStatus;
  providerStatus: string | null;
  attempt: number;
  createdAt: Date;
  sdkFinishedAt: Date | null;
  inReviewAt: Date | null;
  lastPolledAt: Date | null;
  resolvedAt: Date | null;
  pollStoppedAt: Date | null;
}

export function isActiveSession(session: Pick<KycSession, 'status'>): boolean {
  return (ACTIVE_SESSION_STATUSES as readonly string[]).includes(session.status);
}

export function newSession(input: {
  id: string;
  accountId: string;
  provider: KycProviderName;
  providerSessionId: string;
  attempt: number;
  now: Date;
}): KycSession {
  return {
    id: input.id,
    accountId: input.accountId,
    provider: input.provider,
    providerSessionId: input.providerSessionId,
    status: 'ABERTA',
    providerStatus: null,
    attempt: input.attempt,
    createdAt: input.now,
    sdkFinishedAt: null,
    inReviewAt: null,
    lastPolledAt: null,
    resolvedAt: null,
    pollStoppedAt: null,
  };
}

/** O aviso de conclusão do SDK (R-SES-07). Repetir o aviso não muda nada. */
export function withSdkFinished(session: KycSession, now: Date): KycSession {
  if (session.status !== 'ABERTA') return session;
  return { ...session, status: 'SDK_CONCLUIDO', sdkFinishedAt: now };
}

/** A conta entrou em `EM_ANALISE` por esta sessão (R-DEC-03). */
export function withInReview(session: KycSession, now: Date, providerStatus: string): KycSession {
  if (!isActiveSession(session)) return session;
  return { ...session, status: 'EM_ANALISE', inReviewAt: session.inReviewAt ?? now, providerStatus };
}

/** Decisão final aplicada (R-DEC-03). */
export function withResolved(session: KycSession, now: Date, providerStatus: string): KycSession {
  if (!isActiveSession(session)) return session;
  return { ...session, status: 'RESOLVIDA', resolvedAt: now, providerStatus };
}

/** `Abandoned` ou `Expired` (R-SES-09). Uma sessão já resolvida ou substituída não muda. */
export function withEnded(session: KycSession, now: Date, providerStatus: string): KycSession {
  if (!isActiveSession(session)) return session;
  return { ...session, status: 'ENCERRADA', resolvedAt: now, providerStatus };
}

export function withSuperseded(session: KycSession, now: Date): KycSession {
  if (!isActiveSession(session)) return session;
  return { ...session, status: 'SUBSTITUIDA', resolvedAt: now };
}

export function withPolled(session: KycSession, now: Date, providerStatus: string | null): KycSession {
  return { ...session, lastPolledAt: now, providerStatus: providerStatus ?? session.providerStatus };
}

export function withPollStopped(session: KycSession, now: Date): KycSession {
  return { ...session, pollStoppedAt: now };
}

/**
 * Início da contagem do limite de desistência (R-REC-05 e R-REC-06): a conclusão do SDK, a entrada em análise
 * ou, sem aviso, a criação da sessão.
 */
export function pollClockStart(session: KycSession): Date {
  if (session.status === 'EM_ANALISE') return session.inReviewAt ?? session.createdAt;
  return session.sdkFinishedAt ?? session.createdAt;
}
