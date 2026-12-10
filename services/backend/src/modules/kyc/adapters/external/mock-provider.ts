import { randomUUID } from 'node:crypto';
import type { CreatedProviderSession, KycProvider, ProviderDecision } from '../../application/ports';

/**
 * Adapter do mock (LC-U3-06), só com `ADAPTER_KYC=mock`: sem rede e sem credenciais. A sessão é falsa (`mock-...`),
 * e a decisão só aparece depois do aviso de conclusão do SDK. O valor devolvido é qualquer decisão final: o
 * `KycDecisionService` a troca pela do último dígito do CPF (R-MCK-02).
 */
export class MockKycProvider implements KycProvider {
  constructor(private readonly newId: () => string = randomUUID) {}

  async createSession(): Promise<CreatedProviderSession> {
    return {
      providerSessionId: `mock-${this.newId()}`,
      sessionToken: `mock-token-${this.newId()}`,
      provider: 'mock',
    };
  }

  async getDecision(input: { providerSessionId: string; sdkFinished: boolean }): Promise<ProviderDecision> {
    if (!input.sdkFinished) return { outcome: { kind: 'PENDING' }, providerStatus: 'In Progress' };
    return { outcome: { kind: 'DECISION', decision: 'APPROVED' }, providerStatus: 'Approved' };
  }
}
