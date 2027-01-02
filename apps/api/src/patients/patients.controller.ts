import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../auth/auth.decorators';
import { PatientsService } from './patients.service';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Post()
  @RequirePermission('patient:create')
  create(@Body() body: unknown) {
    return this.patientsService.create(body);
  }

  @Get()
  @RequirePermission('patient:read')
  search(@Query('search') search?: string) {
    return this.patientsService.search(search ?? '');
  }

  @Get(':id')
  @RequirePermission('patient:read')
  getById(@Param('id') id: string) {
    return this.patientsService.getById(id);
  }
}
