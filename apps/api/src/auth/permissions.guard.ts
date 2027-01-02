import { decideAccess } from '@doctoroncall/domain';
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRED_PERMISSION_KEY } from './auth.decorators';
import type { AuthenticatedRequest } from './auth.guard';

/**
 * Permission guard (FR-AUTH-05): runs after AuthGuard and enforces the domain
 * RBAC matrix for routes marked with `@RequirePermission(...)`. Only an `allow`
 * decision passes; `masked` and `approval_required` decisions are denied here
 * until their dedicated workflows land (support/auditor panels).
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride<string>(REQUIRED_PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (permission === undefined) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (user === undefined) {
      throw new ForbiddenException('Authentication required before permission check');
    }
    if (decideAccess(user.role, permission) !== 'allow') {
      throw new ForbiddenException(`Role "${user.role}" may not perform "${permission}"`);
    }
    return true;
  }
}
