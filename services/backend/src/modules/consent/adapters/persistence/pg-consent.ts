import type { Kysely } from 'kysely';
import type { DocumentType } from '@kyc/shared';
import type { Database } from '../../../database';
import type {
  ConsentDocument,
  ConsentDocumentRepository,
  ConsentRecordReader,
} from '../../application/consent-service';
import type { StoredConsentRecord } from '../../domain/record';

export class PgConsentDocumentRepository implements ConsentDocumentRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async listCurrent(): Promise<ConsentDocument[]> {
    const rows = await this.db
      .selectFrom('consent_document_current as c')
      .innerJoin('consent_documents as d', (join) =>
        join.onRef('d.document_type', '=', 'c.document_type').onRef('d.version', '=', 'c.version'),
      )
      .select(['d.document_type', 'd.version', 'd.title', 'd.content', 'd.content_hash'])
      .orderBy('d.document_type', 'desc')
      .execute();
    return rows.map((r) => ({
      documentType: r.document_type as DocumentType,
      version: r.version,
      title: r.title,
      content: r.content,
      contentHash: r.content_hash,
    }));
  }

  async find(documentType: DocumentType, version: string): Promise<ConsentDocument | null> {
    const r = await this.db
      .selectFrom('consent_documents')
      .select(['document_type', 'version', 'title', 'content', 'content_hash'])
      .where('document_type', '=', documentType)
      .where('version', '=', version)
      .executeTakeFirst();
    return r
      ? {
          documentType: r.document_type as DocumentType,
          version: r.version,
          title: r.title,
          content: r.content,
          contentHash: r.content_hash,
        }
      : null;
  }
}

export class PgConsentRecordReader implements ConsentRecordReader {
  constructor(private readonly db: Kysely<Database>) {}

  async findById(id: string): Promise<StoredConsentRecord | null> {
    const r = await this.db.selectFrom('consent_records').selectAll().where('id', '=', id).executeTakeFirst();
    return r
      ? {
          id: r.id,
          accountId: r.account_id,
          documentType: r.document_type as DocumentType,
          documentVersion: r.document_version,
          documentHash: r.document_hash,
          acceptedAt: r.accepted_at.toISOString(),
          recordHash: r.record_hash,
          recordHashVersion: r.record_hash_version,
        }
      : null;
  }
}
