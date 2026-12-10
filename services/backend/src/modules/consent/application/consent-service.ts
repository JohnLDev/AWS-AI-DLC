import type { DocumentType } from '@kyc/shared';
import type { CurrentVersions, DraftConsent } from '../../registration/domain/draft';
import { sealRecord, verifyRecord, type StoredConsentRecord } from '../domain/record';

export interface ConsentDocument {
  documentType: DocumentType;
  version: string;
  title: string;
  content: string;
  contentHash: string;
}

export interface ConsentDocumentRepository {
  listCurrent(): Promise<ConsentDocument[]>;
  find(documentType: DocumentType, version: string): Promise<ConsentDocument | null>;
}

export interface ConsentRecordReader {
  findById(id: string): Promise<StoredConsentRecord | null>;
}

/** Usado pelo `registration` para saber as versões vigentes. */
export interface ConsentCatalog {
  currentVersions(): Promise<CurrentVersions>;
}

/** CRED-02 e CRED-03. */
export class ConsentService implements ConsentCatalog {
  constructor(
    private readonly documents: ConsentDocumentRepository,
    private readonly records: ConsentRecordReader,
    private readonly generateId: () => string,
  ) {}

  getCurrentDocuments(): Promise<ConsentDocument[]> {
    return this.documents.listCurrent();
  }

  async currentVersions(): Promise<CurrentVersions> {
    const docs = await this.documents.listCurrent();
    const versions: Partial<Record<DocumentType, string>> = {};
    for (const doc of docs) versions[doc.documentType] = doc.version;
    if (!versions.TERMS_OF_USE || !versions.PRIVACY_POLICY)
      throw new Error('current consent documents are not published');
    return versions as CurrentVersions;
  }

  /** Monta os registros imutáveis a partir dos aceites do rascunho, com o hash da versão aceita. */
  async buildRecords(accountId: string, consents: DraftConsent[]): Promise<StoredConsentRecord[]> {
    const records: StoredConsentRecord[] = [];
    for (const consent of consents) {
      const doc = await this.documents.find(consent.documentType, consent.documentVersion);
      if (!doc)
        throw new Error(`consent document ${consent.documentType}@${consent.documentVersion} not found`);
      records.push(
        sealRecord({
          id: this.generateId(),
          accountId,
          documentType: consent.documentType,
          documentVersion: consent.documentVersion,
          documentHash: doc.contentHash,
          acceptedAt: new Date(consent.acceptedAt).toISOString(),
        }),
      );
    }
    return records;
  }

  /** R-CON-07. */
  async verifyAcceptance(
    id: string,
  ): Promise<{ documentHashMatches: boolean; recordHashMatches: boolean } | null> {
    const record = await this.records.findById(id);
    if (!record) return null;
    const doc = await this.documents.find(record.documentType, record.documentVersion);
    if (!doc) return { documentHashMatches: false, recordHashMatches: false };
    return verifyRecord(record, doc.content);
  }
}
