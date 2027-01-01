import {
  patientCreateSchema,
  type Patient as PatientResponse,
  type Sex,
} from '@doctoroncall/contracts';
import type { Patient as PatientRow } from '@doctoroncall/db';
import {
  findDuplicateCandidates,
  normalizeNameForMatch,
  normalizePhone,
  type DuplicateCandidate,
} from '@doctoroncall/domain';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { encryptNin, NinCryptoError } from './nin-crypto';

export interface CreatePatientResult {
  readonly patient: PatientResponse;
  readonly duplicateCandidates: readonly DuplicateCandidate[];
}

const SEX_VALUES: readonly string[] = ['female', 'male', 'other', 'unknown'];

/**
 * Patient registration (FR-PAT-01/02/03).
 *
 * Duplicate policy: likely/probable matches block creation with 409 unless the
 * caller explicitly confirms (`confirmDuplicate`); possible matches are returned
 * as warnings on the created record. NINs are encrypted at rest (AES-256-GCM).
 * Authentication/authorisation for these endpoints arrives with the identity
 * milestone (FR-AUTH); the domain rules are already enforced here.
 */
@Injectable()
export class PatientsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(rawBody: unknown): Promise<CreatePatientResult> {
    const parsed = patientCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid patient registration',
        issues: parsed.error.issues,
      });
    }
    const { nin, confirmDuplicate, ...fields } = parsed.data;
    const phone = normalizePhone(fields.phone);

    const candidates = await this.findCandidates(fields.fullName, phone);
    const blocking = candidates.some(
      (c) => c.verdict === 'likely_same_person' || c.verdict === 'probable_duplicate',
    );
    if (blocking && confirmDuplicate !== true) {
      throw new ConflictException({
        code: 'DUPLICATE_WARNING',
        message:
          'A possible duplicate patient already exists. Resend with confirmDuplicate=true if this is a different person.',
        candidates,
      });
    }

    let ninCiphertext: string | null = null;
    if (nin !== undefined) {
      try {
        ninCiphertext = encryptNin(nin, process.env.NIN_ENCRYPTION_KEY ?? '');
      } catch (error) {
        if (error instanceof NinCryptoError) {
          throw new InternalServerErrorException('NIN_ENCRYPTION_KEY is not configured correctly');
        }
        throw error;
      }
    }

    const [patient] = await this.prisma.$transaction([
      this.prisma.patient.create({
        data: {
          // Patient ids are client-generatable UUIDs (offline-first); online
          // registration mints one here in the same format.
          id: randomUUID(),
          fullName: fields.fullName,
          phone,
          sex: fields.sex ?? null,
          dateOfBirth:
            fields.dateOfBirth !== undefined
              ? new Date(`${fields.dateOfBirth}T00:00:00.000Z`)
              : null,
          ageEstimateYears: fields.ageEstimateYears ?? null,
          location: fields.location ?? null,
          language: fields.language,
          ninCiphertext,
        },
      }),
      this.prisma.auditEvent.create({
        data: {
          action: 'patient.created',
          entityType: 'patient',
          metadata: {
            phoneLast4: phone.slice(-4),
            duplicateWarning: candidates.length > 0,
            confirmedDuplicate: blocking && confirmDuplicate === true,
          },
        },
      }),
    ]);

    return {
      patient: this.toResponse(patient!),
      duplicateCandidates: candidates,
    };
  }

  async search(term: string): Promise<{ patients: PatientResponse[] }> {
    const query = term.trim();
    if (query === '') {
      throw new BadRequestException('search term is required');
    }

    let canonicalPhone: string | null = null;
    try {
      canonicalPhone = normalizePhone(query);
    } catch {
      canonicalPhone = null;
    }

    const rows = await this.prisma.patient.findMany({
      where: {
        OR: [
          { fullName: { contains: query, mode: 'insensitive' } },
          ...(canonicalPhone !== null ? [{ phone: canonicalPhone }] : []),
        ],
      },
      orderBy: { fullName: 'asc' },
      take: 20,
    });
    return { patients: rows.map((row) => this.toResponse(row)) };
  }

  async getById(id: string): Promise<PatientResponse> {
    const row = await this.prisma.patient.findUnique({ where: { id } });
    if (row === null) {
      throw new NotFoundException(`Patient "${id}" not found`);
    }
    return this.toResponse(row);
  }

  private async findCandidates(fullName: string, phone: string): Promise<DuplicateCandidate[]> {
    // Recall first (phone or any name token), then let the domain scorer decide.
    const tokens = normalizeNameForMatch(fullName).split(' ').filter(Boolean);
    const rows = await this.prisma.patient.findMany({
      where: {
        OR: [
          { phone },
          ...tokens.map((token) => ({
            fullName: { contains: token, mode: 'insensitive' as const },
          })),
        ],
      },
      take: 100,
    });
    return findDuplicateCandidates(
      { fullName, phone },
      rows.map((row) => ({ id: row.id, fullName: row.fullName, phone: row.phone })),
    );
  }

  private toResponse(row: PatientRow): PatientResponse {
    return {
      id: row.id,
      fullName: row.fullName,
      phone: row.phone,
      sex: row.sex !== null && SEX_VALUES.includes(row.sex) ? (row.sex as Sex) : 'unknown',
      dateOfBirth: row.dateOfBirth !== null ? row.dateOfBirth.toISOString().slice(0, 10) : null,
      ageEstimateYears: row.ageEstimateYears,
      location: row.location,
      language: row.language,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
