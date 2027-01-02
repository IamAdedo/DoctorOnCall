import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { RequirePermission } from '../auth/auth.decorators';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { ConsultationsService } from './consultations.service';

@Controller('consultations')
export class ConsultationsController {
  constructor(private readonly consultationsService: ConsultationsService) {}

  @Post()
  @HttpCode(201)
  @RequirePermission('consultation:create')
  create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.consultationsService.create(body, request.user!);
  }

  // Declared before `:id` so "queue" is never captured as an id.
  @Get('queue')
  @RequirePermission('consultation:read')
  queue(@Query('status') status?: string) {
    return this.consultationsService.queue(status);
  }

  @Get(':id')
  @RequirePermission('consultation:read')
  getById(@Param('id') id: string) {
    return this.consultationsService.getById(id);
  }

  // Participation endpoint: any authenticated party to the consultation may
  // post (patient replies included); lifecycle effects are domain-driven.
  @Post(':id/messages')
  @HttpCode(201)
  addMessage(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.consultationsService.addMessage(id, body, request.user!);
  }

  @Post(':id/notes')
  @HttpCode(201)
  @RequirePermission('consultation:update')
  addNote(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.consultationsService.addNote(id, body, request.user!);
  }

  @Post(':id/transition')
  @HttpCode(200)
  @RequirePermission('consultation:update')
  transition(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.consultationsService.transition(id, body, request.user!);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermission('consultation:update')
  assign(@Param('id') id: string, @Body() body: unknown) {
    return this.consultationsService.assign(id, body);
  }
}
