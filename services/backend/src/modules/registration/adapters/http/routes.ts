import {
  addressSchema,
  consentsSchema,
  passwordSchema,
  personalDataSchema,
  phoneCodeSchema,
  phoneSchema,
} from '@kyc/shared';
import type { Request, Response } from 'express';
import { validate } from '../../../../platform/http/validate';
import type { RouteDefinition } from '../../../../platform/http/routes';
import { HOUR_MS, type RateLimiter } from '../../../../platform/rate-limit/limiter';
import type { PasswordPolicy } from '../../../auth/application/password-policy';
import type { ConsentService } from '../../../consent/application/consent-service';
import type { AccountCreationService } from '../../../../services/account-creation-service';
import type { Draft } from '../../domain/draft';
import type { RegistrationService } from '../../application/registration-service';

const draftOf = (res: Response) => res.locals.draft as Draft;
const ipOf = (res: Response) => String(res.locals.clientIp);

export interface RegistrationRouteDeps {
  registration: RegistrationService;
  consents: ConsentService;
  accountCreation: AccountCreationService;
  passwordPolicy: PasswordPolicy;
  limiter: RateLimiter;
  passwordCheckPerDraftHour: number;
}

/** Contratos da API `/v1` da U2 (business-logic-model.md). */
export function registrationRoutes(deps: RegistrationRouteDeps): RouteDefinition[] {
  const draft = { kind: 'authenticated', authenticator: 'draft' } as const;
  return [
    {
      method: 'post',
      path: '/v1/registration-drafts',
      access: { kind: 'public', reason: 'starts an anonymous registration; rate limited by IP (R-RL-01)' },
      handler: async (_req, res) => {
        const { draftToken, view } = await deps.registration.startDraft(ipOf(res));
        res.status(201).json({ draftToken, expiresAt: view.expiresAt, step: view.step });
      },
    },
    {
      method: 'get',
      path: '/v1/registration-drafts/current',
      access: draft,
      handler: async (_req, res) => {
        res.json(await deps.registration.getDraft(draftOf(res)));
      },
    },
    {
      method: 'put',
      path: '/v1/registration-drafts/current/personal-data',
      access: draft,
      handler: async (req: Request, res) => {
        const data = validate(personalDataSchema, req.body);
        res.json(await deps.registration.savePersonalData(draftOf(res), data, ipOf(res)));
      },
    },
    {
      method: 'put',
      path: '/v1/registration-drafts/current/address',
      access: draft,
      handler: async (req, res) => {
        res.json(await deps.registration.saveAddress(draftOf(res), validate(addressSchema, req.body)));
      },
    },
    {
      method: 'post',
      path: '/v1/registration-drafts/current/phone-codes',
      access: draft,
      handler: async (req, res) => {
        const { phone } = validate(phoneSchema, req.body);
        res.status(202).json(await deps.registration.requestPhoneCode(draftOf(res), phone));
      },
    },
    {
      method: 'post',
      path: '/v1/registration-drafts/current/phone-verifications',
      access: draft,
      handler: async (req, res) => {
        const { code } = validate(phoneCodeSchema, req.body);
        res.json(await deps.registration.verifyPhoneCode(draftOf(res), code));
      },
    },
    {
      method: 'put',
      path: '/v1/registration-drafts/current/consents',
      access: draft,
      handler: async (req, res) => {
        const { acceptances } = validate(consentsSchema, req.body);
        res.json(await deps.registration.saveConsents(draftOf(res), acceptances));
      },
    },
    {
      method: 'delete',
      path: '/v1/registration-drafts/current',
      access: draft,
      handler: async (_req, res) => {
        await deps.registration.discard(draftOf(res));
        res.status(204).end();
      },
    },
    {
      method: 'get',
      path: '/v1/consent-documents/current',
      access: { kind: 'public', reason: 'published consent documents are public' },
      handler: async (_req, res) => {
        const docs = await deps.consents.getCurrentDocuments();
        res.json(
          docs.map((d) => ({
            documentType: d.documentType,
            version: d.version,
            title: d.title,
            content: d.content,
            contentHash: d.contentHash,
          })),
        );
      },
    },
    {
      method: 'post',
      path: '/v1/password-checks',
      access: draft,
      handler: async (req, res) => {
        const current = draftOf(res);
        await deps.limiter.consume(
          { name: 'password-check:draft', limit: deps.passwordCheckPerDraftHour, windowMs: HOUR_MS },
          current.id,
        );
        const { password } = validate(passwordSchema, req.body);
        await deps.passwordPolicy.validate(password, {
          cpf: current.personalData?.cpf,
          birthDate: current.personalData?.birthDate,
        });
        res.json({ ok: true });
      },
    },
    {
      method: 'post',
      path: '/v1/accounts',
      access: { kind: 'authenticated', authenticator: 'draftForAccount' },
      handler: async (req, res) => {
        const { password } = validate(passwordSchema, req.body);
        res.status(201).json(await deps.accountCreation.create(draftOf(res), password, ipOf(res)));
      },
    },
  ];
}
