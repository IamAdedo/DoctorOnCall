import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from './auth.guard';
import { DevicesService } from './devices.service';

@UseGuards(AuthGuard)
@Controller('devices')
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  @Post()
  enroll(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.devicesService.enroll(request.user!.userId, body);
  }

  @Get()
  list(@Req() request: AuthenticatedRequest) {
    return this.devicesService.listForUser(request.user!.userId);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.devicesService.revoke(request.user!.userId, id);
  }
}
