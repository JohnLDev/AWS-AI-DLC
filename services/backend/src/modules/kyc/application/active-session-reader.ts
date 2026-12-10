import type { ActiveSessionReader } from '../../account/application/ports';
import type { KycStore } from './ports';

/** Liga a leitura da sessão ativa, feita pela conta, ao armazenamento do módulo `kyc`. */
export function createActiveSessionReader(store: Pick<KycStore, 'findActiveSession'>): ActiveSessionReader {
  return {
    async findActiveSession(accountId) {
      const session = await store.findActiveSession(accountId);
      if (!session) return null;
      if (
        session.status !== 'ABERTA' &&
        session.status !== 'SDK_CONCLUIDO' &&
        session.status !== 'EM_ANALISE'
      ) {
        return null;
      }
      return { status: session.status, pollStoppedAt: session.pollStoppedAt };
    },
  };
}
