import {
  assignConsultationRequestSchema,
  consultationDetailSchema,
  consultationMessageCreateSchema,
  consultationMessageResponseSchema,
  consultationNoteCreateSchema,
  consultationNoteResponseSchema,
  consultationResponseSchema,
  consultationStatusSchema,
  createConsultationRequestSchema,
  transitionConsultationRequestSchema,
  type ConsultationDetail,
  type ConsultationResponse,
  type ConsultationStatus,
  type Urgency,
} from '@doctoroncall/contracts';
import type { Prisma } from '@doctoroncall/db';
import {
  ACTIVE_QUEUE_STATUSES,
  assertTransition,
  ConsultationTransitionError,
  isTerminalConsultationStatus,
  nextStatusAfterMessage,
  sortConsultationQueue,
} from '@doctoroncall/domain';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';

interface ConsultationRowLike {
  readonly id: string;
  readonly patientId: string | null;
  readonly triageSessionId: string | null;
  readonly clinicianId: string | null;
  readonly status: string;
  readonly urgency: string;
  readonly chiefComplaint: string | null;
  readonly channel: string;
  readonly firstResponseAt: Date | null;
  readonly closedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly _count: { readonly messages: number };
}

const URGENCY_VALUES: readonly string[] = [
  'self_care',
  'routine',
  'semi_urgent',
  'urgent',
  'emergency',
];

function badRequest(message: string, issues: unknown): BadRequestException {
  return new BadRequestException({ message, issues });
}

/**
 * Consultations (FR-CON-01..07): creation (manual or from triage, inheriting
 * patient + effective urgency), urgency-ordered queue, async messaging with
 * automatic status movement, signed SOAP notes, lifecycle transitions and
 * clinician assignment. Domain lifecycle/queue rules are enforced here.
 */
@Injectable()
export class ConsultationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(rawBody: unknown, user: AuthenticatedUser): Promise<ConsultationResponse> {
    const parsed = createConsultationRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid consultation create request', parsed.error.issues);
    }

    let patientId = parsed.data.patientId ?? null;
    let urgency: Urgency = 'routine';
    const triageSessionId = parsed.data.triageSessionId ?? null;

    if (triageSessionId !== null) {
      const session = await this.prisma.triageSession.findUnique({
        where: { id: triageSessionId },
      });
      if (session === null) {
        throw new NotFoundException(`Triage session "${triageSessionId}" not found`);
      }
      patientId ??= session.patientId;
      const effective = session.outcomeUrgency ?? session.urgencyFloor ?? 'routine';
      urgency = URGENCY_VALUES.includes(effective) ? (effective as Urgency) : 'routine';
    }

    const [consultation] = await this.prisma.$transaction([
      this.prisma.consultation.create({
        data: {
          patientId,
          triageSessionId,
          urgency,
          chiefComplaint: parsed.data.chiefComplaint ?? null,
          channel: 'api',
          createdByUserId: user.userId,
        },
        include: { _count: { select: { messages: true } } },
      }),
      this.prisma.auditEvent.create({
        data: {
          action: 'consultation.created',
          actorUserId: user.userId,
          actorRole: user.role,
          entityType: 'consultation',
          metadata: {
            urgency,
            hasTriageSession: triageSessionId !== null,
          } as Prisma.InputJsonValue,
        },
      }),
    ]);

    return this.toResponse(consultation!);
  }

  async queue(statusParam?: string): Promise<{ consultations: ConsultationResponse[] }> {
    let statuses: readonly string[];
    if (statusParam !== undefined) {
      const parsed = consultationStatusSchema.safeParse(statusParam);
      if (!parsed.success) {
        throw badRequest('Invalid status filter', parsed.error.issues);
      }
      statuses = [parsed.data];
    } else {
      statuses = ACTIVE_QUEUE_STATUSES;
    }

    const rows = await this.prisma.consultation.findMany({
      where: { status: { in: [...statuses] } },
      include: { _count: { select: { messages: true } } },
      take: 500,
    });

    const ordered = sortConsultationQueue(
      rows.map((row) => ({
        id: row.id,
        urgency: URGENCY_VALUES.includes(row.urgency) ? (row.urgency as Urgency) : 'routine',
        status: row.status,
        createdAtMs: row.createdAt.getTime(),
      })),
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      consultations: ordered
        .map((item) => byId.get(item.id))
        .filter((row): row is NonNullable<typeof row> => row !== undefined)
        .map((row) => this.toResponse(row)),
    };
  }

  async getById(id: string): Promise<ConsultationDetail> {
    const row = await this.prisma.consultation.findUnique({
      where: { id },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        notes: { orderBy: { signedAt: 'asc' } },
        _count: { select: { messages: true } },
      },
    });
    if (row === null) {
      throw new NotFoundException(`Consultation "${id}" not found`);
    }
    return consultationDetailSchema.parse({
      ...this.toResponse(row),
      messages: row.messages.map((message) =>
        consultationMessageResponseSchema.parse({
          id: message.id,
          consultationId: message.consultationId,
          senderUserId: message.senderUserId,
          senderRole: message.senderRole,
          body: message.body,
          createdAt: message.createdAt.toISOString(),
        }),
      ),
      notes: row.notes.map((note) =>
        consultationNoteResponseSchema.parse({
          id: note.id,
          consultationId: note.consultationId,
          clinicianId: note.clinicianId,
          subjective: note.subjective,
          objective: note.objective,
          assessment: note.assessment,
          plan: note.plan,
          signedAt: note.signedAt.toISOString(),
        }),
      ),
    });
  }

  async addMessage(id: string, rawBody: unknown, user: AuthenticatedUser) {
    const parsed = consultationMessageCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid message', parsed.error.issues);
    }
    const consultation = await this.loadRow(id);
    const status = consultation.status as ConsultationStatus;
    if (isTerminalConsultationStatus(status)) {
      throw new ConflictException({
        code: 'CONSULTATION_CLOSED',
        message: `Consultation "${id}" is ${status} and no longer accepts messages`,
      });
    }

    const nextStatus = nextStatusAfterMessage(status, user.role);
    const firstResponseAt =
      consultation.firstResponseAt ?? (user.role !== 'patient' ? new Date() : null);

    const [message] = await this.prisma.$transaction([
      this.prisma.consultationMessage.create({
        data: {
          consultationId: id,
          senderUserId: user.userId,
          senderRole: user.role,
          body: parsed.data.body,
        },
      }),
      this.prisma.consultation.update({
        where: { id },
        data: {
          status: nextStatus,
          ...(firstResponseAt !== null ? { firstResponseAt } : {}),
        },
      }),
    ]);

    return consultationMessageResponseSchema.parse({
      id: message!.id,
      consultationId: message!.consultationId,
      senderUserId: message!.senderUserId,
      senderRole: message!.senderRole,
      body: message!.body,
      createdAt: message!.createdAt.toISOString(),
    });
  }

  async addNote(id: string, rawBody: unknown, user: AuthenticatedUser) {
    const parsed = consultationNoteCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid consultation note', parsed.error.issues);
    }
    const consultation = await this.loadRow(id);
    const status = consultation.status as ConsultationStatus;
    if (isTerminalConsultationStatus(status)) {
      throw new ConflictException({
        code: 'CONSULTATION_CLOSED',
        message: `Consultation "${id}" is ${status} and no longer accepts notes`,
      });
    }

    const [note] = await this.prisma.$transaction([
      this.prisma.consultationNote.create({
        data: {
          consultationId: id,
          clinicianId: user.userId,
          subjective: parsed.data.subjective ?? null,
          objective: parsed.data.objective ?? null,
          assessment: parsed.data.assessment ?? null,
          plan: parsed.data.plan ?? null,
        },
      }),
      this.prisma.consultation.update({
        where: { id },
        data: {
          status: status === 'open' ? 'in_review' : status,
          firstResponseAt: consultation.firstResponseAt ?? new Date(),
        },
      }),
    ]);

    return consultationNoteResponseSchema.parse({
      id: note!.id,
      consultationId: note!.consultationId,
      clinicianId: note!.clinicianId,
      subjective: note!.subjective,
      objective: note!.objective,
      assessment: note!.assessment,
      plan: note!.plan,
      signedAt: note!.signedAt.toISOString(),
    });
  }

  async transition(
    id: string,
    rawBody: unknown,
    user: AuthenticatedUser,
  ): Promise<ConsultationResponse> {
    const parsed = transitionConsultationRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid transition request', parsed.error.issues);
    }
    const consultation = await this.loadRow(id);
    const from = consultation.status as ConsultationStatus;
    try {
      assertTransition(from, parsed.data.status);
    } catch (error) {
      if (error instanceof ConsultationTransitionError) {
        throw new ConflictException({
          code: error.code,
          from: error.from,
          to: error.to,
          message: error.message,
        });
      }
      throw error;
    }

    const closing = ['resolved', 'closed', 'cancelled'].includes(parsed.data.status);
    const updated = await this.prisma.consultation.update({
      where: { id },
      data: {
        status: parsed.data.status,
        ...(closing ? { closedAt: consultation.closedAt ?? new Date() } : {}),
      },
      include: { _count: { select: { messages: true } } },
    });
    await this.prisma.auditEvent.create({
      data: {
        action: 'consultation.transition',
        actorUserId: user.userId,
        actorRole: user.role,
        entityType: 'consultation',
        entityId: id,
        metadata: { from, to: parsed.data.status } as Prisma.InputJsonValue,
      },
    });
    return this.toResponse(updated);
  }

  async assign(id: string, rawBody: unknown): Promise<ConsultationResponse> {
    const parsed = assignConsultationRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid assignment request', parsed.error.issues);
    }
    await this.loadRow(id);
    const updated = await this.prisma.consultation.update({
      where: { id },
      data: { clinicianId: parsed.data.clinicianId, assignedAt: new Date() },
      include: { _count: { select: { messages: true } } },
    });
    return this.toResponse(updated);
  }

  private async loadRow(id: string): Promise<ConsultationRowLike> {
    const row = await this.prisma.consultation.findUnique({
      where: { id },
      include: { _count: { select: { messages: true } } },
    });
    if (row === null) {
      throw new NotFoundException(`Consultation "${id}" not found`);
    }
    return row;
  }

  private toResponse(row: ConsultationRowLike): ConsultationResponse {
    return consultationResponseSchema.parse({
      id: row.id,
      patientId: row.patientId,
      triageSessionId: row.triageSessionId,
      clinicianId: row.clinicianId,
      status: row.status,
      urgency: URGENCY_VALUES.includes(row.urgency) ? row.urgency : 'routine',
      chiefComplaint: row.chiefComplaint,
      channel: row.channel,
      messageCount: row._count.messages,
      firstResponseAt: row.firstResponseAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  }
}
