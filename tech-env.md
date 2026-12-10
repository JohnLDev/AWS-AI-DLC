# Technical Environment: Luby - Onboarding com KYC em app mobile (Projeto 3)

## Project Technical Summary

- **Project Name**: Luby - Onboarding com KYC em app mobile (Projeto 3)
- **Project Type**: Greenfield
- **Primary Runtime Environment**: Cloud
- **Cloud Provider**: AWS
- **Target Deployment Model**: Containers (Amazon ECS)
- **Team Size**: 4 people
- **Team Experience**: Mobile, backend and AWS

## Programming Languages

### Required Languages

| Language   | Version                                              | Purpose                    | Rationale                                              |
| ---------- | ---------------------------------------------------- | -------------------------- | ------------------------------------------------------ |
| TypeScript | 6.0 (pin exact patch at project start) | Mobile app and backend  | One language across app and backend. TypeScript 7.0 has no programmatic API yet, which ts-jest and typescript-eslint need; revisit at 7.1 |
| Node.js    | 26 (Active LTS, pin exact patch at project start) | Backend runtime     | Required by Express and the Expo toolchain. Confirm Expo SDK support |

### Permitted Languages

| Language | Conditions for Use                                                       |
| -------- | ------------------------------------------------------------------------ |
| Native modules (Swift/Kotlin) | Only if the Didit mobile SDK requires them. Confirm in sandbox testing. |

### Prohibited Languages

| Language | Reason                                                                 |
| -------- | ---------------------------------------------------------------------- |
| None defined | Prefer current versions. Do not use end-of-life runtime versions.   |

### Package Manager

- **npm** for all dependency management. Commit `package-lock.json`.

## Frameworks and Libraries

### Required Frameworks

| Framework/Library              | Version | Domain             | Rationale                          |
| ------------------------------ | ------- | ------------------ | ---------------------------------- |
| React Native with Expo         | Latest stable | Mobile app (iOS and Android) | Same UI on both platforms |
| Expo Router                    | Latest stable | App navigation | Default navigation for Expo        |
| Express                        | Latest stable | Backend REST API | Team decision                      |
| Jest                           | Latest stable | Tests (backend and app) | Team decision                 |
| React Native Testing Library   | Latest stable | App component tests | Standard with Jest (TBD, confirm in workshop) |
| ESLint and Prettier            | Latest stable | Lint and formatting | Default TypeScript ecosystem configuration |
| Terraform                      | Latest stable | Infrastructure as code | Team decision                   |

### Preferred Libraries

| Library    | Purpose                            | Use When                              |
| ---------- | ---------------------------------- | ------------------------------------- |
| zod        | Request validation                 | Validating any external input in the backend |
| supertest  | HTTP tests                         | Testing Express routes                |
| ts-jest    | TypeScript support in Jest         | Backend tests                         |
| jest-expo  | Jest preset for Expo               | App tests                             |

### Prohibited Libraries

| Library | Reason                       | Alternative |
| ------- | ---------------------------- | ----------- |
| None defined | No library is blocked by Luby or security. Prefer maintained, up-to-date packages. | n/a |

### Mobile SDK Note

- The Didit mobile SDK probably does not run in Expo Go. Plan for a development build with a config plugin or native module. Confirm in sandbox testing before the workshop.

## Cloud Environment

- **Region**: `us-east-1`
- **Account structure**: one AWS account per environment. The workshop uses a single environment.
- **Terraform state**: S3 backend with state locking.

### Service Allow List

| Service                     | Approved Use Cases                                  | Constraints                                           |
| --------------------------- | --------------------------------------------------- | ----------------------------------------------------- |
| Amazon ECS                  | Run the backend container                           | Launch type TBD (Fargate suggested)                   |
| Amazon RDS for PostgreSQL   | Primary data store                                  | Store only the KYC result and process ID, never document images |
| Amazon Cognito              | Users and tokens (candidate, evaluate in workshop)  | Login is performed by the backend with CPF and password |
| AWS Secrets Manager         | Sensitive credentials (Didit, database)             |                                                       |
| AWS Systems Manager Parameter Store | Non-sensitive configuration                 |                                                       |
| Supporting services (ECR, load balancer, CloudWatch, VPC and similar) | Mapped by AI-DLC during Infrastructure Design | Must be listed in the infrastructure design |

### Service Disallow List

| Service | Reason | Alternative |
| ------- | ------ | ----------- |
| None defined | n/a  | n/a         |

## Preferred Technologies and Patterns

### Architecture Pattern

Modular monolith, deployed as a single container on ECS. Modules are split by domain (for example identity, consent, kyc). Cross-module calls go through each module's public interface.

### API Design Standards

- **Style**: REST over JSON
- **Versioning**: URL prefix `/v1` (TBD, confirm)
- **Naming Convention**: plural nouns in kebab-case for routes (for example `/v1/consents`). Code, routes and commits in English. User-facing text in Portuguese.
- **Error Format**: RFC 9457, `application/problem+json`

```json
{
  "type": "about:blank",
  "title": "Invalid request",
  "status": 400,
  "detail": "documentVersion: Invalid"
}
```

### Data Patterns

- **Primary Data Store**: RDS for PostgreSQL
- **Caching Strategy**: TBD

## Security Requirements

### Authentication and Authorization

- **Auth Method**: Cognito manages users and tokens. The backend performs the login: it receives CPF and password and authenticates against Cognito. Mapping CPF to the Cognito identifier is decided in Infrastructure Design.
- **Account lockout**: access is blocked after wrong attempts. Exact limit TBD.
- **Authorization Model**: an account approved by KYC can reach the home screen. Denied or in-review accounts cannot.

### Data Protection

- **Encryption at Rest**: TBD, defined in NFR Requirements
- **Encryption in Transit**: TBD, defined in NFR Requirements
- **PII Handling**: data minimisation. The backend keeps only the Didit result and process ID. Document images stay with the KYC provider.
- **Consent proof**: each acceptance stores document version, date and time, and SHA-256 hash of the accepted document. The backend computes the hash from the document text it holds, not from client input.

### Secrets Management

- **Storage**: AWS Secrets Manager for sensitive credentials, SSM Parameter Store for non-sensitive configuration
- **Prohibited Practices**: no secrets in code, logs or committed environment files

### Compliance

- **Standards**: LGPD
- **Security Framework**: OWASP Top 10 and OWASP ASVS level 2 for the backend. OWASP MASVS for the mobile app.
- **Open point**: `us-east-1` places personal data of Brazilian customers outside Brazil. Legal and compliance must confirm data residency before production.
- **Bot protection**: optional extension at sign-up and login.

### Dependency Security

- **Scanning**: TBD
- **License Policy**: TBD

## Testing Requirements

| Test Type   | Required | Coverage Target | Tooling |
| ----------- | -------- | --------------- | ------- |
| Unit        | Yes      | 80% of lines on the backend. On the app, 80% of business logic, with purely visual screens excluded (TBD, confirm) | Jest |
| Integration | Yes      | Backend routes and persistence | Jest, supertest |
| End-to-End (native) | Workshop success criterion | Full flow in the Didit sandbox, from the first data field to the home screen, for approved and denied results | Manual on a physical device, with automated backend checks |
| UI automation (native) | Yes | Every app user story (U2, U3, U4). Android on each PR, iOS on merge to main | Appium 4.x (XCUITest, UiAutomator2) with WebdriverIO, on Release builds in simulator and emulator. Liveness stays in the manual device e2e. |
| Contract    | No (extension) | n/a        | n/a     |
| Performance | No (extension) | n/a        | n/a     |
| Security    | No (extension) | n/a        | n/a     |

### CI/CD Testing Gates

CI runs on GitHub Actions.

| Pipeline Stage | Required Checks                                           | Failure Action |
| -------------- | --------------------------------------------------------- | -------------- |
| Pre-commit     | TBD                                                       | TBD            |
| Pull Request   | Lint, typecheck, tests (with 80% coverage threshold), `terraform validate` | Block merge |
| Pre-deploy     | TBD                                                       | TBD            |
| Post-deploy    | TBD                                                       | TBD            |

## Example Code Patterns

The examples below use `zod`, `supertest`, `ts-jest`, `expo-router`, `jest-expo` and `@testing-library/react-native`. They have not been executed yet. Run the tests on the first day.

### Domain function: `src/modules/consent/consent.service.ts`

```ts
import { createHash } from 'node:crypto';

export type DocumentType = 'TERMS_OF_USE' | 'PRIVACY_POLICY';

export interface ConsentRecord {
  id: string;
  accountId: string;
  documentType: DocumentType;
  documentVersion: string;
  documentHash: string; // SHA-256 hex of the exact document text accepted
  acceptedAt: string; // ISO 8601, UTC
}

export interface ConsentRepository {
  save(record: ConsentRecord): Promise<void>;
}

export interface DocumentCatalog {
  getContent(type: DocumentType, version: string): Promise<string | null>;
}

export interface ConsentDeps {
  repository: ConsentRepository;
  documents: DocumentCatalog;
  now: () => Date;
  generateId: () => string;
}

export interface RecordConsentInput {
  accountId: string;
  documentType: DocumentType;
  documentVersion: string;
}

export class DocumentNotFoundError extends Error {
  constructor(type: DocumentType, version: string) {
    super(`Document ${type} version ${version} not found`);
    this.name = 'DocumentNotFoundError';
  }
}

export function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function recordConsent(
  input: RecordConsentInput,
  deps: ConsentDeps,
): Promise<ConsentRecord> {
  const content = await deps.documents.getContent(input.documentType, input.documentVersion);
  if (content === null) {
    throw new DocumentNotFoundError(input.documentType, input.documentVersion);
  }

  const record: ConsentRecord = {
    id: deps.generateId(),
    accountId: input.accountId,
    documentType: input.documentType,
    documentVersion: input.documentVersion,
    documentHash: sha256Hex(content),
    acceptedAt: deps.now().toISOString(),
  };

  await deps.repository.save(record);
  return record;
}
```

### Endpoint: `src/modules/consent/consent.router.ts`

```ts
import { Response, Router } from 'express';
import { z } from 'zod';
import { ConsentDeps, DocumentNotFoundError, recordConsent } from './consent.service';

const bodySchema = z.object({
  documentType: z.enum(['TERMS_OF_USE', 'PRIVACY_POLICY']),
  documentVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
});

function sendProblem(res: Response, status: number, title: string, detail: string): void {
  res
    .status(status)
    .type('application/problem+json')
    .json({ type: 'about:blank', title, status, detail });
}

export function createConsentRouter(deps: ConsentDeps): Router {
  const router = Router();

  // POST /v1/consents
  // res.locals.accountId is set by the authentication middleware.
  router.post('/v1/consents', async (req, res) => {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendProblem(res, 400, 'Invalid request', parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }

    try {
      const record = await recordConsent(
        { accountId: res.locals.accountId as string, ...parsed.data },
        deps,
      );
      res.status(201).json(record);
    } catch (error) {
      if (error instanceof DocumentNotFoundError) {
        sendProblem(res, 422, 'Unknown document', error.message);
        return;
      }
      sendProblem(res, 500, 'Internal error', 'Unexpected error');
    }
  });

  return router;
}
```

### Backend tests: `src/modules/consent/consent.test.ts`

```ts
import express from 'express';
import request from 'supertest';
import { createConsentRouter } from './consent.router';
import { ConsentDeps, ConsentRecord, recordConsent, sha256Hex } from './consent.service';

const TERMS_TEXT = 'Terms of use v1.0.0 full text';

function buildDeps(saved: ConsentRecord[] = []): ConsentDeps {
  return {
    repository: { save: async (record) => void saved.push(record) },
    documents: {
      getContent: async (type, version) =>
        type === 'TERMS_OF_USE' && version === '1.0.0' ? TERMS_TEXT : null,
    },
    now: () => new Date('2026-12-08T12:00:00.000Z'),
    generateId: () => 'consent-1',
  };
}

describe('recordConsent', () => {
  it('stores version, timestamp and SHA-256 hash of the accepted document', async () => {
    const saved: ConsentRecord[] = [];

    const record = await recordConsent(
      { accountId: 'acc-1', documentType: 'TERMS_OF_USE', documentVersion: '1.0.0' },
      buildDeps(saved),
    );

    expect(record).toEqual({
      id: 'consent-1',
      accountId: 'acc-1',
      documentType: 'TERMS_OF_USE',
      documentVersion: '1.0.0',
      documentHash: sha256Hex(TERMS_TEXT),
      acceptedAt: '2026-12-08T12:00:00.000Z',
    });
    expect(saved).toEqual([record]);
  });

  it('rejects an unknown document version without saving anything', async () => {
    const saved: ConsentRecord[] = [];

    await expect(
      recordConsent(
        { accountId: 'acc-1', documentType: 'TERMS_OF_USE', documentVersion: '9.9.9' },
        buildDeps(saved),
      ),
    ).rejects.toThrow('not found');
    expect(saved).toHaveLength(0);
  });
});

describe('POST /v1/consents', () => {
  function buildApp() {
    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.accountId = 'acc-1';
      next();
    });
    app.use(createConsentRouter(buildDeps()));
    return app;
  }

  it('returns 201 with the stored consent', async () => {
    const res = await request(buildApp())
      .post('/v1/consents')
      .send({ documentType: 'TERMS_OF_USE', documentVersion: '1.0.0' });

    expect(res.status).toBe(201);
    expect(res.body.documentHash).toBe(sha256Hex(TERMS_TEXT));
  });

  it('returns 400 as problem+json for an invalid body', async () => {
    const res = await request(buildApp())
      .post('/v1/consents')
      .send({ documentType: 'OTHER', documentVersion: 'x' });

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.title).toBe('Invalid request');
  });

  it('returns 422 as problem+json for an unknown document version', async () => {
    const res = await request(buildApp())
      .post('/v1/consents')
      .send({ documentType: 'TERMS_OF_USE', documentVersion: '9.9.9' });

    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
  });
});
```

### Mobile navigation layout: `app/onboarding/_layout.tsx`

```tsx
import { Stack } from 'expo-router';

export default function OnboardingLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
```

### Mobile API call: `src/features/onboarding/api/consent.api.ts`

```ts
export type DocumentType = 'TERMS_OF_USE' | 'PRIVACY_POLICY';

export interface AcceptConsentParams {
  documentType: DocumentType;
  documentVersion: string;
}

// The Authorization header is added by the shared HTTP client once authentication exists.
export async function acceptConsent(params: AcceptConsentParams): Promise<void> {
  const response = await fetch(`${process.env.EXPO_PUBLIC_API_URL}/v1/consents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { title?: string } | null;
    throw new Error(problem?.title ?? 'Request failed');
  }
}
```

### Mobile screen: `app/onboarding/consent.tsx`

```tsx
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { acceptConsent } from '../../src/features/onboarding/api/consent.api';

const DOCUMENT_VERSION = '1.0.0';

export default function ConsentScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAccept() {
    setLoading(true);
    setError(null);
    try {
      await acceptConsent({ documentType: 'TERMS_OF_USE', documentVersion: DOCUMENT_VERSION });
      await acceptConsent({ documentType: 'PRIVACY_POLICY', documentVersion: DOCUMENT_VERSION });
      router.push('/onboarding/identity');
    } catch {
      setError('Não foi possível registrar o aceite. Tente novamente.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={{ flex: 1, padding: 24, justifyContent: 'center' }}>
      <Text accessibilityRole="header" style={{ fontSize: 22, marginBottom: 16 }}>
        Termos de uso e Política de privacidade
      </Text>
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Aceitar e continuar"
        disabled={loading}
        onPress={handleAccept}
      >
        {loading ? <ActivityIndicator /> : <Text>Aceitar e continuar</Text>}
      </Pressable>
    </View>
  );
}
```

### Mobile destination screen: `app/onboarding/identity.tsx`

```tsx
import { Text, View } from 'react-native';

export default function IdentityScreen() {
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
      <Text accessibilityRole="header">Validação de identidade</Text>
    </View>
  );
}
```

### Mobile test: `__tests__/onboarding/consent.test.tsx`

```tsx
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import ConsentScreen from '../../app/onboarding/consent';
import { acceptConsent } from '../../src/features/onboarding/api/consent.api';

const push = jest.fn();

jest.mock('expo-router', () => ({ useRouter: () => ({ push }) }));
jest.mock('../../src/features/onboarding/api/consent.api');

const acceptConsentMock = jest.mocked(acceptConsent);

describe('ConsentScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('records both acceptances and navigates to identity validation', async () => {
    acceptConsentMock.mockResolvedValue(undefined);
    render(<ConsentScreen />);

    fireEvent.press(screen.getByRole('button', { name: 'Aceitar e continuar' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/onboarding/identity'));
    expect(acceptConsentMock).toHaveBeenCalledTimes(2);
    expect(acceptConsentMock).toHaveBeenCalledWith({
      documentType: 'TERMS_OF_USE',
      documentVersion: '1.0.0',
    });
  });

  it('shows an error and stays on the screen when the request fails', async () => {
    acceptConsentMock.mockRejectedValue(new Error('Request failed'));
    render(<ConsentScreen />);

    fireEvent.press(screen.getByRole('button', { name: 'Aceitar e continuar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível registrar o aceite');
    expect(push).not.toHaveBeenCalled();
  });
});
```

## Open Questions

- Exact TypeScript 6.0 and Node.js 26 patch versions: pin at project start.
- ECS launch type (Fargate suggested).
- Data residency under LGPD with region `us-east-1`: legal and compliance to confirm before production.
- Account lockout limit, encryption details, caching strategy, dependency scanning and license policy: TBD (NFR Requirements).
- CI gates for pre-commit, pre-deploy and post-deploy: TBD.
- Native end-to-end against the Didit sandbox: manual on a physical device. UI automation uses Appium on the native Release builds.
- Didit mobile SDK compatibility with Expo (development build or config plugin): confirm in sandbox testing before the workshop.
- Example code has not been executed: run the tests on day 1.
