import {
  answerTriageRequestSchema,
  publishTriageTemplateRequestSchema,
  startTriageSessionRequestSchema,
  triageSessionDetailSchema,
  triageSessionResponseSchema,
  triageTemplateSchema,
  type AnswerValue,
  type TriageSessionDetail,
  type TriageSessionResponse,
  type TriageTemplate,
  type Urgency,
} from '@doctoroncall/contracts';
import type { Prisma, TriageSession as TriageSessionRow } from '@doctoroncall/db';
import {
  advanceTriageSession,
  answerQuestion,
  publishTriageTemplate,
  startTriageSession,
  TriageSessionError,
  TriageTemplateInvalidError,
  type RedFlagEscalation,
  type TriageSession as DomainSession,
} from '@doctoroncall/domain';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface PublishedTemplateSummary {
  readonly templateId: string;
  readonly version: number;
  readonly status: string;
  readonly name: string;
}

/**
 * Triage publishing + session lifecycle over Postgres (FR-TRI-03/04/06/08).
 * The pure domain engine owns all clinical branching; this service persists
 * published template versions immutably and the session/answer trail.
 */
@Injectable()
export class TriageService {
  constructor(private readonly prisma: PrismaService) {}

  async publishTemplate(rawBody: unknown): Promise<{
    templateId: string;
    version: number;
    status: 'published';
  }> {
    const parsed = publishTriageTemplateRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid publish request',
        issues: parsed.error.issues,
      });
    }

    let published: TriageTemplate;
    try {
      published = publishTriageTemplate(
        parsed.data.template,
        parsed.data.catalogs,
        parsed.data.requiredLocales,
      );
    } catch (error) {
      if (error instanceof TriageTemplateInvalidError) {
        throw new UnprocessableEntityException({
          code: 'TEMPLATE_INVALID',
          message: error.message,
          errors: error.errors,
        });
      }
      throw error;
    }

    try {
      await this.prisma.triageTemplateVersion.create({
        data: {
          templateId: published.id,
          version: published.version,
          status: 'published',
          definition: published as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException({
          code: 'TEMPLATE_VERSION_EXISTS',
          message: `Template "${published.id}" version ${published.version} is already published and immutable`,
        });
      }
      throw error;
    }

    return { templateId: published.id, version: published.version, status: 'published' };
  }

  async listTemplates(): Promise<{ templates: PublishedTemplateSummary[] }> {
    const rows = await this.prisma.triageTemplateVersion.findMany({
      where: { status: 'published' },
      orderBy: [{ templateId: 'asc' }, { version: 'desc' }],
    });
    return {
      templates: rows.map((row) => ({
        templateId: row.templateId,
        version: row.version,
        status: row.status,
        name:
          ((row.definition as { name?: unknown })?.name as string | undefined) ?? row.templateId,
      })),
    };
  }

  async startSession(rawBody: unknown, userId: string): Promise<TriageSessionResponse> {
    const parsed = startTriageSessionRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid session start request',
        issues: parsed.error.issues,
      });
    }

    const templateRow = await this.prisma.triageTemplateVersion.findFirst({
      where: {
        templateId: parsed.data.templateId,
        status: 'published',
        ...(parsed.data.templateVersion !== undefined
          ? { version: parsed.data.templateVersion }
          : {}),
      },
      orderBy: { version: 'desc' },
    });
    if (templateRow === null) {
      throw new NotFoundException(
        `No published triage template "${parsed.data.templateId}"${
          parsed.data.templateVersion !== undefined ? ` version ${parsed.data.templateVersion}` : ''
        }`,
      );
    }

    const template = triageTemplateSchema.parse(templateRow.definition);
    const domainSession = startTriageSession(template);

    const row = await this.prisma.triageSession.create({
      data: {
        id: randomUUID(),
        patientId: parsed.data.patientId ?? null,
        templateId: template.id,
        templateVersion: template.version,
        triageTemplateVersionId: templateRow.id,
        status: domainSession.status,
        currentNodeId: domainSession.currentNodeId,
        urgencyFloor: domainSession.urgencyFloor,
        escalations: domainSession.escalations as unknown as Prisma.InputJsonValue,
        ...this.outcomeColumns(domainSession),
        completedAt: domainSession.outcome !== null ? new Date() : null,
        createdByUserId: userId,
      },
      include: { answers: true },
    });
    return this.toResponse(row, 0);
  }

  async getSession(id: string): Promise<TriageSessionDetail> {
    const loaded = await this.loadSession(id);
    return triageSessionDetailSchema.parse({
      ...this.toResponse(loaded.row, loaded.row.answers.length),
      answers: loaded.row.answers.map((answer) => ({
        nodeId: answer.nodeId,
        value: answer.value as AnswerValue,
        sequence: answer.sequence,
      })),
    });
  }

  async answer(id: string, rawBody: unknown): Promise<TriageSessionResponse> {
    const parsed = answerTriageRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid answer',
        issues: parsed.error.issues,
      });
    }

    const loaded = await this.loadSession(id);
    let next: DomainSession;
    try {
      next = answerQuestion(
        loaded.template,
        loaded.domainSession,
        parsed.data.value,
        new Date().toISOString(),
      );
    } catch (error) {
      throw this.mapSessionError(error);
    }

    const answeredNodeId = loaded.domainSession.currentNodeId;
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.triageAnswer.create({
        data: {
          sessionId: id,
          nodeId: answeredNodeId,
          value: parsed.data.value as unknown as Prisma.InputJsonValue,
          sequence: loaded.row.answers.length,
          answeredAt: new Date(),
        },
      });
      return tx.triageSession.update({
        where: { id },
        data: {
          status: next.status,
          currentNodeId: next.currentNodeId,
          urgencyFloor: next.urgencyFloor,
          escalations: next.escalations as unknown as Prisma.InputJsonValue,
          ...this.outcomeColumns(next),
          completedAt: next.outcome !== null ? new Date() : null,
        },
        include: { answers: { orderBy: { sequence: 'asc' } } },
      });
    });
    return this.toResponse(row, row.answers.length);
  }

  async advance(id: string): Promise<TriageSessionResponse> {
    const loaded = await this.loadSession(id);
    let next: DomainSession;
    try {
      next = advanceTriageSession(loaded.template, loaded.domainSession);
    } catch (error) {
      throw this.mapSessionError(error);
    }

    const row = await this.prisma.triageSession.update({
      where: { id },
      data: {
        status: next.status,
        currentNodeId: next.currentNodeId,
        urgencyFloor: next.urgencyFloor,
        escalations: next.escalations as unknown as Prisma.InputJsonValue,
        ...this.outcomeColumns(next),
        completedAt: next.outcome !== null ? new Date() : null,
      },
      include: { answers: { orderBy: { sequence: 'asc' } } },
    });
    return this.toResponse(row, row.answers.length);
  }

  private async loadSession(id: string): Promise<{
    row: TriageSessionRow & {
      answers: { nodeId: string; value: Prisma.JsonValue; sequence: number }[];
    };
    template: TriageTemplate;
    domainSession: DomainSession;
  }> {
    const row = await this.prisma.triageSession.findUnique({
      where: { id },
      include: { answers: { orderBy: { sequence: 'asc' } } },
    });
    if (row === null) {
      throw new NotFoundException(`Triage session "${id}" not found`);
    }

    const templateRow =
      row.triageTemplateVersionId !== null
        ? await this.prisma.triageTemplateVersion.findUnique({
            where: { id: row.triageTemplateVersionId },
          })
        : await this.prisma.triageTemplateVersion.findFirst({
            where: { templateId: row.templateId, version: row.templateVersion },
          });
    if (templateRow === null) {
      throw new NotFoundException(
        `Template version ${row.templateVersion} of "${row.templateId}" not found`,
      );
    }
    const template = triageTemplateSchema.parse(templateRow.definition);

    const domainSession: DomainSession = {
      templateId: row.templateId,
      templateVersion: row.templateVersion,
      currentNodeId: row.currentNodeId,
      status: row.status === 'completed' ? 'completed' : 'in_progress',
      answers: row.answers.map((answer) => ({
        nodeId: answer.nodeId,
        value: answer.value as AnswerValue,
      })),
      urgencyFloor: row.urgencyFloor as Urgency | null,
      escalations: row.escalations as unknown as RedFlagEscalation[],
      outcome:
        row.status === 'completed' && row.outcomeId !== null
          ? {
              outcomeId: row.outcomeId,
              urgency: row.outcomeUrgency as Urgency,
              baseUrgency: row.baseUrgency as Urgency,
              adviceKey: row.adviceKey ?? '',
              referralRequired: row.referralRequired ?? false,
              escalated: row.escalated ?? false,
            }
          : null,
    };

    return { row, template, domainSession };
  }

  private outcomeColumns(session: DomainSession) {
    if (session.outcome === null) {
      return {
        outcomeId: null,
        outcomeUrgency: null,
        baseUrgency: null,
        adviceKey: null,
        referralRequired: null,
        escalated: null,
      };
    }
    return {
      outcomeId: session.outcome.outcomeId,
      outcomeUrgency: session.outcome.urgency,
      baseUrgency: session.outcome.baseUrgency,
      adviceKey: session.outcome.adviceKey,
      referralRequired: session.outcome.referralRequired,
      escalated: session.outcome.escalated,
    };
  }

  private mapSessionError(error: unknown): Error {
    if (error instanceof TriageSessionError) {
      if (error.code === 'invalid_answer') {
        return new BadRequestException({ code: error.code, message: error.message });
      }
      return new ConflictException({ code: error.code, message: error.message });
    }
    return error as Error;
  }

  private toResponse(row: TriageSessionRow, answerCount: number): TriageSessionResponse {
    return triageSessionResponseSchema.parse({
      id: row.id,
      patientId: row.patientId,
      templateId: row.templateId,
      templateVersion: row.templateVersion,
      status: row.status === 'completed' ? 'completed' : 'in_progress',
      currentNodeId: row.currentNodeId,
      urgencyFloor: (row.urgencyFloor as Urgency | null) ?? null,
      answerCount,
      outcome:
        row.status === 'completed' && row.outcomeId !== null
          ? {
              outcomeId: row.outcomeId,
              urgency: row.outcomeUrgency as Urgency,
              baseUrgency: row.baseUrgency as Urgency,
              adviceKey: row.adviceKey ?? '',
              referralRequired: row.referralRequired ?? false,
              escalated: row.escalated ?? false,
            }
          : null,
    });
  }
}
