import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { RequirePermission } from '../auth/auth.decorators';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { TriageService } from './triage.service';

@Controller('triage')
export class TriageController {
  constructor(private readonly triageService: TriageService) {}

  @Post('templates')
  @HttpCode(201)
  @RequirePermission('triage_template:publish')
  publishTemplate(@Body() body: unknown) {
    return this.triageService.publishTemplate(body);
  }

  @Get('templates')
  @RequirePermission('triage_template:read')
  listTemplates() {
    return this.triageService.listTemplates();
  }

  @Post('sessions')
  @HttpCode(201)
  startSession(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.triageService.startSession(body, request.user!.userId);
  }

  @Get('sessions/:id')
  getSession(@Param('id') id: string) {
    return this.triageService.getSession(id);
  }

  @Post('sessions/:id/answers')
  @HttpCode(200)
  answer(@Param('id') id: string, @Body() body: unknown) {
    return this.triageService.answer(id, body);
  }

  @Post('sessions/:id/advance')
  @HttpCode(200)
  advance(@Param('id') id: string) {
    return this.triageService.advance(id);
  }
}
