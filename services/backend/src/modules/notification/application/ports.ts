import type { PushPlatform } from '../domain/push';

export interface PushTokenRecord {
  accountId: string;
  token: string;
  platform: PushPlatform;
}

export interface PushTokenRepository {
  /**
   * Grava o token da conta, substituindo o anterior. O mesmo token só pertence a uma conta: se outra conta o tinha,
   * ele sai dela na mesma transação (R-PSH-02).
   */
  upsertMovingToken(record: PushTokenRecord, now: Date): Promise<void>;
  findByAccount(accountId: string): Promise<PushTokenRecord | null>;
  deleteByAccount(accountId: string): Promise<void>;
}

export type PushSendResult = 'SENT' | 'DEVICE_NOT_REGISTERED';

export interface PushMessage {
  title: string;
  body: string;
  data: { type: 'ACCOUNT_STATUS' };
}

/** Adapters: `ExpoPushSender` e `MockPushSender`. Qualquer outra falha lança erro, e o outbox repete. */
export interface PushSender {
  send(input: { token: string; message: PushMessage }): Promise<PushSendResult>;
}
