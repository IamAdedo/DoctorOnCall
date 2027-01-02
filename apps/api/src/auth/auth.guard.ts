import type { Role } from '@doctoroncall/contracts';
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from './auth.decorators';
import { verifyAccessToken } from './tokens';

export interface AuthenticatedUser {
  readonly userId: string;
  readonly role: Role;
}

export type AuthenticatedRequest = Request & { user?: AuthenticatedUser };

/**
 * Bearer-token guard (FR-AUTH-04/05). Verifies the RS256 access token and
 * attaches `{ userId, role }` to the request. Routes marked `@Public()` skip it.
 * Permission checks run in PermissionsGuard on top of this identity.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (header === undefined || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer access token');
    }

    try {
      const payload = verifyAccessToken(
        header.slice('Bearer '.length),
        process.env.AUTH_PUBLIC_KEY_PEM ?? '',
      );
      request.user = { userId: payload.sub, role: payload.role as Role };
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
    return true;
  }
}
